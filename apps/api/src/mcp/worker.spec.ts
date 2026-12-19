import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runImportCleanup } from "./cleanup";
import { createApp } from "../app";
import { oauthAccessToken, trackedSubscriptionTable, user } from "../db/schema";
import type { Bindings } from "../request-context";
import { createPreviewFixture, previewUserId } from "./preview-fixture";
import { createScope, digestMcpToken, issuerMetadata, mcpPath, mcpScopes, previewScope, profileScope, protectedMetadata } from "./oauth";

const origin = "https://subtrack.example.test";
const clientId = "https://chatgpt.com/oauth/client.json";
const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
const oauthPath = "/api/auth/oauth2";
const resource = origin + mcpPath;
const verifier = "v".repeat(64);
const challenge = createHash("sha256").update(verifier).digest("base64url");

// Shape of the published ChatGPT CIMD document, including unused options.
const chatGptDocument = {
  client_id: clientId,
  client_uri: "https://chatgpt.com/",
  client_name: "ChatGPT",
  redirect_uris: [redirectUri],
  token_endpoint_auth_method: "private_key_jwt",
  token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
  grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
  response_types: ["code"],
  token_endpoint_auth_signing_alg: "RS256",
  jwks_uri: "https://chatgpt.com/oauth/jwks.json",
};

describe("authenticated read-only MCP Worker", () => {
  let fixture: Awaited<ReturnType<typeof createPreviewFixture>>;
  let app: ReturnType<typeof createApp>;
  let fetchDocument: ReturnType<typeof vi.fn>;
  const bindings = {
    MCP_ENABLED: "true", MCP_ORIGIN: origin, MCP_CLIENT_ID: clientId, MCP_REDIRECT_URI: redirectUri,
  } as Bindings;
  let activeBindings = bindings;
  function request(path: string, init: RequestInit = {}, env = activeBindings) {
    return app.fetch(new Request(origin + path, { ...init, redirect: "manual" }), env);
  }
  function json(path: string, body: unknown, cookie?: string) {
    return request(path, {
      method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  }
  function form(path: string, fields: Record<string, string>) {
    return request(path, { method: "POST", body: new URLSearchParams(fields) });
  }
  async function signup(email: string) {
    const response = await json("/api/auth/sign-up/email", { name: email.split("@")[0], email, password: "ignored-local-password-42" });
    expect(response.status).toBe(200);
    return response.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  }
  function authorizeParams(scope = mcpScopes.join(" ")) {
    return new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: "code", resource,
      state: "local-state", scope, code_challenge: challenge, code_challenge_method: "S256",
    });
  }
  async function grant(cookie: string, scope?: string, prompt = false) {
    const params = authorizeParams(scope);
    if (prompt) params.set("prompt", "consent");
    const response = await request(oauthPath + "/authorize?" + params, { headers: { cookie, accept: "text/html" } });
    const location = new URL(response.headers.get("location") ?? "/", origin);
    expect(location.pathname).toBe("/mcp-connect/consent");
    const granted = await json(oauthPath + "/consent", { accept: true, oauth_query: location.search.slice(1) }, cookie);
    expect(granted.status).toBe(200);
    const callback = new URL((await granted.json() as { url: string }).url);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("local-state");
    expect(callback.searchParams.get("iss")).toBe(origin + "/api/auth");
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();
    return code!;
  }
  function exchange(code: string, proof = verifier) {
    return form(oauthPath + "/token", {
      grant_type: "authorization_code", client_id: clientId, redirect_uri: redirectUri, resource,
      code, code_verifier: proof,
    });
  }
  async function issue(cookie: string, scope?: string): Promise<string> {
    const response = await exchange(await grant(cookie, scope));
    expect(response.status).toBe(200);
    const result = await response.json() as { access_token: string; refresh_token?: string; expires_in: number };
    expect(result.access_token).toBeTruthy();
    expect(result.refresh_token).toBeUndefined();
    expect(result.expires_in).toBe(600);
    return result.access_token;
  }
  async function connect(token: string) {
    const client = new Client({ name: "subtrack-worker-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
      fetch: (url, init) => {
        const requested = new URL(String(url));
        const headers = new Headers(init?.headers);
        headers.set("authorization", "Bearer " + token);
        return request(requested.pathname + requested.search, { ...init, headers });
      },
    }));
    return client;
  }
  const withToken = (token: string) => request(mcpPath, { method: "POST", headers: { authorization: "Bearer " + token } });

  beforeEach(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-mcp-test-secret-not-for-production");
    vi.stubEnv("GOOGLE_CLIENT_ID", "mock-google");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "mock-google-secret");
    fixture = await createPreviewFixture();
    const migration = await readFile(new URL("../../migrations/0033_readonly_mcp_oauth.sql", import.meta.url), "utf8");
    fixture.sqlite.exec(migration.split("--> statement-breakpoint").find((statement) => statement.trim().startsWith("CREATE TRIGGER"))!);
    activeBindings = bindings;
    app = createApp(() => fixture.db);
    fetchDocument = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(clientId);
      return Response.json(chatGptDocument);
    });
    vi.stubGlobal("fetch", fetchDocument);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fixture.sqlite.close();
  });

  async function enableWrite() {
    const owner = await signup("mcp-writer@example.test");
    const outsider = await signup("mcp-outsider@example.test");
    fixture.sqlite.exec("update user set email_verified = 1");
    const migration = await readFile(new URL("../../migrations/0034_mcp_subscription_import.sql", import.meta.url), "utf8");
    fixture.sqlite.exec(migration);
    activeBindings = { ...bindings, MCP_STAGING_MODE: "true", MCP_WRITE_ENABLED: "true", MCP_IMPORT_CLEANUP_ENABLED: "true",
      MCP_STAGING_TEST_EMAIL: "mcp-writer@example.test" };
    return { owner, outsider };
  }

  const nextCandidate = (serviceName: string, planName = "Standard") => ({
    serviceName, planName, amount: 1700, currency: "JPY", cycle: "monthly",
    billingDay: 25, nextBillingDate: "2099-12-25",
  });
  const writeScope = [...mcpScopes, createScope].join(" ");
  const prepare = async (client: Client, ...subscriptions: ({ serviceName: string } & Record<string, unknown>)[]) => {
    const data = (await client.callTool({ name: "prepare_subscription_import", arguments: { subscriptions } })).structuredContent;
    expect(data).toHaveProperty("batchId");
    return (data as { batchId: string }).batchId;
  };
  const create = (client: Client, batchId: string) =>
    client.callTool({ name: "create_subscriptions", arguments: { batchId } });
  const importRoute = (id: string) => mcpPath + "/import/" + id;
  const approve = (id: string, cookie: string, candidateIds = [1]) =>
    json(importRoute(id), { candidateIds }, cookie);

  it.each([1, 10, 20])("bounds DB calls for %i approved candidates and replays the same receipts", async (count) => {
    const { owner } = await enableWrite();
    fixture.sqlite.exec(`insert into user_entitlement (id, user_id, key, source, granted_at)
      select 'benchmark', id, 'premium_lifetime', 'test', 1 from user where email = 'mcp-writer@example.test'`);
    const client = await connect(await issue(owner, writeScope));
    try {
      const candidates = Array.from({ length: count }, (_, i) => nextCandidate("Sample " + i));
      const id = await prepare(client, ...candidates);
      expect((await approve(id, owner, candidates.map((_, i) => i + 1))).status).toBe(204);
      const statements = vi.spyOn(fixture.sqlite, "prepare");
      const first = (await create(client, id)).structuredContent;
      const queries = statements.mock.calls.length;
      statements.mockRestore();
      // One token lookup, batch, settings and identity list; then live access,
      // receipt lookup and guarded INSERT per new candidate.
      expect(queries).toBeLessThanOrEqual(4 + 3 * count);
      expect(first).toMatchObject({ results: candidates.map((_, i) => ({ candidateId: i + 1, status: "created" })) });
      expect((await create(client, id)).structuredContent).toEqual(first);
    } finally { await client.close(); }
  });

  it("rejects a duplicate introduced between guarded inserts and refreshes the snapshot", async () => {
    const { owner } = await enableWrite();
    const client = await connect(await issue(owner, writeScope));
    try {
      const id = await prepare(client, nextCandidate("First"), nextCandidate("Second"), nextCandidate("Third"));
      expect((await approve(id, owner, [1, 2, 3])).status).toBe(204);
      // Simulate a concurrent rename after the first write, invisible to RETURNING.
      fixture.sqlite.exec(`create trigger rename_first after insert on tracked_subscription
        when new.service_name = 'First' begin
          update tracked_subscription set service_name = 'Second' where id = new.id;
        end`);
      expect((await create(client, id)).structuredContent).toMatchObject({
        results: [{ status: "created" }, { status: "possible_duplicate" }, { status: "created" }],
      });
      expect(fixture.sqlite.prepare("select service_name from tracked_subscription where user_id != ? order by id")
        .pluck().all(previewUserId)).toEqual(["Second", "Third"]);
    } finally { await client.close(); }
  });

  it("negotiates a separate write scope and saves only immutable, explicitly selected candidates", async () => {
    const { owner, outsider } = await enableWrite();
    const old = await connect(await issue(owner, mcpScopes.join(" ")));
    const client = await connect(await issue(owner, writeScope));
    try {
      expect((await (await request(protectedMetadata + mcpPath)).json()).scopes_supported).toContain(createScope);
      expect((await old.listTools()).tools.map((tool) => tool.name)).toContain("create_subscriptions");
      expect((await old.callTool({ name: "create_subscriptions", arguments: { batchId: crypto.randomUUID() } })).structuredContent).toEqual({ status: "additional_consent_required" });
      const id = await prepare(client, nextCandidate("Approved synthetic"), nextCandidate("Unchecked synthetic"));
      expect((await create(client, id)).structuredContent).toEqual({ status: "approval_required" });
      expect((await request(importRoute(id))).status).toBe(401);
      expect((await request(importRoute(id), { headers: { cookie: outsider } })).status).toBe(404);
      expect((await approve(id, outsider)).status).toBe(404);
      expect((await request(importRoute(id), { method: "POST", headers: { cookie: owner, origin: "https://other.example.test" } })).status).toBe(403);
      expect((await approve(id, owner, [9])).status).toBe(400);
      expect((await approve(id, owner)).status).toBe(204);
      expect((await approve(id, owner, [2])).status).toBe(409);
      expect((await client.callTool({ name: "create_subscriptions", arguments: { batchId: id, subscriptions: [nextCandidate("Changed")] } })).isError).toBe(true);
      const first = (await create(client, id)).structuredContent;
      expect(first).toMatchObject({ results: [{ candidateId: 1, status: "created", subscriptionId: expect.any(Number) }] });
      app = createApp(() => fixture.db);
      expect((await create(client, id)).structuredContent).toEqual(first);
      expect(fixture.sqlite.prepare("select service_name from tracked_subscription order by id").pluck().all())
        .toEqual(["Example Video", "Approved synthetic"]);
      const read = async () => (await (await request(importRoute(id), { headers: { cookie: owner } })).json());
      expect(await read()).toMatchObject({ staging: true, results: [{ id: 1, status: "saved" }] });
      fixture.sqlite.exec("delete from tracked_subscription where service_name='Approved synthetic'");
      expect(await read()).toMatchObject({ results: [{ id: 1, status: "deleted" }] });
    } finally { await Promise.all([old.close(), client.close()]); }
  });

  it("reviews incomplete drafts and freezes only corrected, unique selections", async () => {
    const { owner } = await enableWrite();
    const client = await connect(await issue(owner, writeScope));
    try {
      fixture.sqlite.exec("update tracked_subscription set user_id = (select id from user where email = 'mcp-writer@example.test')");
      const id = await prepare(client, { serviceName: "Skipped" }, { serviceName: "Draft" });
      const read = async () => (await request(importRoute(id), { headers: { cookie: owner } })).json();
      expect(await read()).toMatchObject({ candidates: [{ id: 1 }, { id: 2, serviceName: "Draft" }] });
      expect((await approve(id, owner, [2])).status).toBe(422);
      const edited = { ...nextCandidate("Edited"), billingDay: "last_day", nextBillingDate: "2099-12-31" };
      const submit = (input: unknown, extra: unknown[] = []) =>
        json(importRoute(id), { candidates: [{ id: 2, input }, ...extra] }, owner);
      expect((await submit({ ...edited, emailBody: "forbidden" })).status).toBe(400);
      expect((await submit({ ...edited, planName: "x".repeat(33000) })).status).toBe(413);
      expect((await submit({ ...edited, billingDay: null })).status).toBe(422);
      expect((await submit({ ...edited, nextBillingDate: "2000-01-01" })).status).toBe(422);
      expect((await submit(edited, [{ id: 2, input: edited }])).status).toBe(400);
      expect((await submit(edited, [{ id: 1, input: edited }])).status).toBe(422);
      expect((await submit({ ...edited, serviceName: "Example Video", planName: null })).status).toBe(422);
      expect((await create(client, id)).structuredContent).toEqual({ status: "approval_required" });
      expect((await submit(edited)).status).toBe(204);
      expect((await submit(nextCandidate("Too late"))).status).toBe(409);
      expect(await read()).toMatchObject({ approvedIds: [2], candidates: [{ id: 2, ...edited, firstPaymentDate: null }] });
      const first = (await create(client, id)).structuredContent;
      expect(first).toMatchObject({ results: [{ candidateId: 2, status: "created" }] });
      expect((await create(client, id)).structuredContent).toEqual(first);
      expect(fixture.sqlite.prepare("select service_name from tracked_subscription order by id").pluck().all())
        .toEqual(["Example Video", "Edited"]);
    } finally { await client.close(); }
  });

  it("reports payment chronology on load and rejects inconsistent edits before approval", async () => {
    const { owner } = await enableWrite();
    const client = await connect(await issue(owner, writeScope));
    try {
      const input = nextCandidate("History fixture");
      const lastPaymentDate = "2025-11-18";
      const id = await prepare(client,
        { ...input, firstPaymentDate: "2025-12-10", lastPaymentDate },
        { ...nextCandidate("Future fixture"), lastPaymentDate: "2099-01-01" },
        { ...nextCandidate("Same day fixture"), lastPaymentDate: input.nextBillingDate },
        { ...nextCandidate("Valid fixture"), firstPaymentDate: lastPaymentDate, lastPaymentDate },
      );
      const response = await request(importRoute(id), { headers: { cookie: owner } });
      expect(await response.json()).toMatchObject({ candidates: [
        { fieldsToReview: ["firstPaymentDate"] },
        { fieldsToReview: ["lastPaymentDate"] },
        { fieldsToReview: ["lastPaymentDate", "nextBillingDate"] },
        { fieldsToReview: [] },
      ] });
      expect((await approve(id, owner)).status).toBe(422);
      const submit = (firstPaymentDate: string) => json(importRoute(id), {
        candidates: [{ id: 1, input: { ...input, firstPaymentDate } }],
      }, owner);
      const invalid = await submit("2025-12-10");
      expect(invalid.status).toBe(422);
      expect(await invalid.json()).toMatchObject({ issues: [{ id: 1, fieldsToReview: ["firstPaymentDate"] }] });
      expect((await submit(lastPaymentDate)).status).toBe(204);
    } finally { await client.close(); }
  });

  it("requires confirmation based on stored payment evidence and drops it on approval", async () => {
    const { owner } = await enableWrite();
    const client = await connect(await issue(owner, writeScope));
    try {
      const candidate = { serviceName: "Example Sketch", lastPaymentDate: "2025-11-30" };
      const id = await prepare(client, candidate);
      const read = async () => (await request(importRoute(id), { headers: { cookie: owner } })).json();
      expect(await read()).toMatchObject({ candidates: [candidate] });
      const input = nextCandidate(candidate.serviceName);
      const submit = (row: object) => json(importRoute(id), { candidates: [{ id: 1, input, ...row }] }, owner);
      expect((await approve(id, owner)).status).toBe(422);
      expect(await (await submit({})).json()).toMatchObject({ issues: [{ fieldsToReview: ["scheduleConfirmed"] }] });
      expect((await submit({ input: { ...input, lastPaymentDate: null } })).status).toBe(400);
      expect(await (await submit({ scheduleConfirmed: true, input: { ...input, nextBillingDate: "2025-11-30" } })).json())
        .toMatchObject({ issues: [{ fieldsToReview: ["nextBillingDate"] }] });
      expect((await submit({ scheduleConfirmed: true })).status).toBe(204);
      expect(JSON.stringify(await read())).not.toContain("lastPaymentDate");
      expect(await read()).toMatchObject({ candidates: [{ firstPaymentDate: null }] });
      expect((await create(client, id)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
    } finally { await client.close(); }
  });

  it("serializes distinct batches, preserving different plans and rejecting expired or disconnected batches", async () => {
    const { owner } = await enableWrite();
    const token = await issue(owner, writeScope);
    const client = await connect(token);
    try {
      const a = await prepare(client, nextCandidate("Concurrent synthetic"));
      const b = await prepare(client, nextCandidate("Concurrent synthetic"));
      const c = await prepare(client, nextCandidate("Concurrent synthetic", "Other plan"));
      const expired = await prepare(client, nextCandidate("Expired synthetic"));
      for (const id of [a, b, c, expired]) expect((await approve(id, owner)).status).toBe(204);
      const outcomes = await Promise.all([a, b].map(async (id) =>
        ((await create(client, id)).structuredContent as { results: { status: string }[] }).results[0].status));
      expect(outcomes.sort()).toEqual(["created", "possible_duplicate"]);
      expect((await create(client, c)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
      fixture.sqlite.prepare("update mcp_import_batch set created_at = 1, expires_at = 2 where id = ?").run(expired);
      expect((await create(client, expired)).structuredContent).toEqual({ status: "batch_unavailable" });
      const pending = await prepare(client, nextCandidate("Revoked synthetic"));
      expect((await approve(pending, owner)).status).toBe(204);
      const code = await grant(owner, writeScope, true);
      const oldCodeHash = await digestMcpToken(code, "authorization_code");
      expect(fixture.sqlite.prepare("select count(*) from mcp_import_code_grant where code_hash = ?").pluck().get(oldCodeHash)).toBe(1);
      expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
      expect((await withToken(token)).status).toBe(401);
      expect(fixture.sqlite.prepare("select count(*) from mcp_import_batch").pluck().get()).toBe(0);
      const next = await connect(await issue(owner, writeScope));
      try {
        expect((await create(next, pending)).structuredContent).toEqual({ status: "batch_unavailable" });
        expect((await exchange(code)).ok).toBe(false);
        // Simulate an exchange paused after consuming a code, then resuming
        // its token insertion after disconnect + a different consent.
        expect(() => fixture.sqlite.prepare(`
          insert into oauth_access_token (
            id, token, client_id, session_id, user_id, scopes, resources, authorization_code_id, expires_at
          ) select 'stale', 'stale', client_id, session_id, user_id, scopes, resources, ?, expires_at
            from oauth_access_token limit 1`).run(oldCodeHash)).toThrow("MCP write authorization is no longer valid");
      } finally { await next.close(); }
    } finally { await client.close(); }
  });

  const publicBindings = {
    ...bindings, MCP_WRITE_ENABLED: "true", MCP_PUBLIC_MODE: "true",
    CRON_ENABLED: "true", MCP_IMPORT_CLEANUP_ENABLED: "true",
  };

  it("requires explicit public mode and scheduled cleanup, and rejects mixed environments", async () => {
    const staging = await request(protectedMetadata + mcpPath, {}, {
      ...bindings, MCP_STAGING_MODE: "true", MCP_STAGING_TEST_EMAIL: "test@example.test", MCP_WRITE_ENABLED: "true",
    });
    expect((await staging.json()).scopes_supported).not.toContain(createScope);
    for (const disabled of ["MCP_WRITE_ENABLED", "MCP_PUBLIC_MODE", "CRON_ENABLED", "MCP_IMPORT_CLEANUP_ENABLED"]) {
      const metadata = await request(protectedMetadata + mcpPath, {}, { ...publicBindings, [disabled]: "false" });
      expect((await metadata.json()).scopes_supported).not.toContain(createScope);
    }
    for (const overrides of [{ MCP_STAGING_MODE: "true" }, { MCP_STAGING_TEST_EMAIL: "tester@example.test" }]) {
      expect((await request(issuerMetadata, {}, { ...publicBindings, ...overrides })).status).toBe(404);
    }
  });

  it("isolates two verified public writers through approval, creation and disconnect", async () => {
    const { owner, outsider } = await enableWrite();
    activeBindings = publicBindings;
    const token = await issue(owner, writeScope);
    const a = await connect(token);
    const b = await connect(await issue(outsider, writeScope));
    try {
      const first = await prepare(a, nextCandidate("Same service"));
      const second = await prepare(b, nextCandidate("Same service"));
      for (const [id, cookie, other, wrongClient] of [
        [first, owner, outsider, b], [second, outsider, owner, a],
      ] as const) {
        expect((await request(importRoute(id), { headers: { cookie: other } })).status).toBe(404);
        expect((await approve(id, other)).status).toBe(404);
        expect((await approve(id, cookie)).status).toBe(204);
        expect((await create(wrongClient, id)).structuredContent).toEqual({ status: "batch_unavailable" });
      }
      const writer = eq(user.email, "mcp-writer@example.test");
      await fixture.db.update(user).set({ emailVerified: false }).where(writer);
      expect((await withToken(token)).status).toBe(401);
      expect((await request(importRoute(first), { headers: { cookie: owner } })).status).toBe(404);
      await fixture.db.update(user).set({ emailVerified: true }).where(writer);
      expect((await create(a, first)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
      await fixture.db.update(user).set({ emailVerified: false }).where(writer);
      expect(await (await request(mcpPath + "/connection", { headers: { cookie: owner } })).json())
        .toEqual({ status: "reconnect_required", permissions: [] });
      expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
      expect((await withToken(token)).status).toBe(401);
      expect((await create(b, second)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
    } finally { await Promise.all([a.close(), b.close()]); }
  });

  it("purges expired drafts, approvals and code bindings without another request", async () => {
    const { owner } = await enableWrite();
    const client = await connect(await issue(owner, writeScope));
    try {
      const live = await prepare(client, nextCandidate("Keep"));
      const old = await prepare(client, nextCandidate("Remove"));
      expect((await approve(old, owner)).status).toBe(204);
      const code = await grant(owner, writeScope, true);
      fixture.sqlite.prepare("update mcp_import_batch set created_at=1, expires_at=2 where id=?").run(old);
      fixture.sqlite.exec(`
        insert into mcp_import_code_grant select 'expired', grant_id, 2 from mcp_import_batch limit 1;
        with recursive rows(n) as (select 1 union all select n+1 from rows where n < 251)
        insert into mcp_import_batch
        select 'old-' || n, user_id, grant_id, 1, 2, '[]', null from rows, mcp_import_batch where id='${live}';
      `);
      expect(await runImportCleanup(fixture.db)).toMatchObject({
        batches: { deleted: 252, remaining: 0 }, codes: { deleted: 1, remaining: 0 },
      });
      expect(await runImportCleanup(fixture.db)).toMatchObject({ batches: { deleted: 0 }, codes: { deleted: 0 } });
      expect((await approve(live, owner)).status).toBe(204);
      expect((await exchange(code)).status).toBe(200);
    } finally { await client.close(); }
  });

  it("reports only the signed-in account's allowed operations and requires reconnection after expiry", async () => {
    const owner = await signup("owner-settings@example.test");
    const other = await signup("other-settings@example.test");
    const status = (cookie?: string) => request(mcpPath + "/connection", { headers: cookie ? { cookie } : {} });
    expect((await status()).status).toBe(401);
    expect((await request(mcpPath + "/connection", {}, { ...bindings, MCP_ENABLED: "false" })).status).toBe(404);
    expect(await (await status(owner)).json()).toEqual({ status: "disconnected" });
    const token = await issue(owner, previewScope);
    const connected = await status(owner);
    expect(connected.headers.get("cache-control")).toBe("no-store");
    expect(await connected.json()).toEqual({ status: "connected", permissions: [previewScope] });
    expect(await (await status(other)).json()).toEqual({ status: "disconnected" });
    expect((await request(mcpPath + "/connection", { headers: { authorization: "Bearer " + token } })).status).toBe(401);
    await fixture.db.update(oauthAccessToken).set({ expiresAt: new Date(0) });
    expect(await (await status(owner)).json()).toEqual({ status: "reconnect_required", permissions: [previewScope] });
    expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
    expect(await (await status(owner)).json()).toEqual({ status: "disconnected" });
  });

  it("blocks a disconnected write grant and its approved batch, while preserving an imported contract", async () => {
    const { owner, outsider } = await enableWrite();
    const token = await issue(owner, writeScope);
    const client = await connect(token);
    try {
      const saved = await prepare(client, nextCandidate("Saved before disconnect"));
      const pending = await prepare(client, nextCandidate("Approved before disconnect"));
      expect((await approve(saved, owner)).status).toBe(204);
      expect((await approve(pending, owner)).status).toBe(204);
      expect((await create(client, saved)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
      const subscriptions = () => fixture.sqlite.prepare("select id, service_name from tracked_subscription order by id").all();
      const before = subscriptions();
      expect(before).toHaveLength(2);
      expect(before).toContainEqual(expect.objectContaining({ service_name: "Saved before disconnect" }));
      const connection = (cookie: string) => request(mcpPath + "/connection", { headers: { cookie } });
      expect(await (await connection(owner)).json()).toEqual({ status: "connected", permissions: [...mcpScopes, createScope] });
      expect((await connection(outsider)).status).toBe(401);

      expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
      expect(await (await connection(owner)).json()).toEqual({ status: "disconnected" });
      expect((await request(mcpPath, {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call",
          params: { name: "create_subscriptions", arguments: { batchId: pending } },
        }),
      })).status).toBe(401);
      const next = await connect(await issue(owner, writeScope));
      try {
        expect((await create(next, pending)).structuredContent).toEqual({ status: "batch_unavailable" });
        expect(subscriptions()).toEqual(before);
      } finally { await next.close(); }
    } finally { await client.close(); }
  });

  it("does not use a still-approved batch after its access token expires", async () => {
    const { owner } = await enableWrite();
    const token = await issue(owner, writeScope);
    const client = await connect(token);
    try {
      const id = await prepare(client, nextCandidate("Still approved"));
      expect((await approve(id, owner)).status).toBe(204);
      fixture.sqlite.prepare("update oauth_access_token set expires_at = 1 where token = ?")
        .run(await digestMcpToken(token, "access_token"));
      expect((await withToken(token)).status).toBe(401);
      expect(fixture.sqlite.prepare("select count(*) from tracked_subscription").pluck().get()).toBe(1);
    } finally { await client.close(); }
  });

  it("cannot revive an approved batch or an old write token after a scope downgrade", async () => {
    const { owner } = await enableWrite();
    const token = await issue(owner, writeScope);
    const client = await connect(token);
    try {
      const id = await prepare(client, nextCandidate("Downgraded synthetic"));
      expect((await approve(id, owner)).status).toBe(204);
      expect((await exchange(await grant(owner, mcpScopes.join(" "), true))).ok).toBe(true);
      const reauthorized = await connect(await issue(owner, writeScope));
      try {
        expect((await withToken(token)).status).toBe(401);
        expect((await create(reauthorized, id)).structuredContent).toEqual({ status: "batch_unavailable" });
      } finally { await reauthorized.close(); }
    } finally { await client.close(); }
  });

  it("reconciles the committed receipt before checking the last free slot", async () => {
    const { owner } = await enableWrite();
    const token = await issue(owner, writeScope);
    const client = await connect(token);
    try {
      for (let i = 1; i <= 4; i++) {
        const id = await prepare(client, nextCandidate("Baseline " + i));
        expect((await approve(id, owner)).status).toBe(204);
        expect((await create(client, id)).structuredContent).toMatchObject({ results: [{ status: "created" }] });
      }
      const both = await prepare(client, nextCandidate("Fifth"), nextCandidate("Sixth"));
      expect((await approve(both, owner, [1, 2])).status).toBe(204);
      const readResults = async () => (await (await request(importRoute(both), { headers: { cookie: owner } })).json()).results;
      expect(await readResults()).toEqual([{ id: 1, status: "unconfirmed" }, { id: 2, status: "unconfirmed" }]);
      const first = (await create(client, both)).structuredContent;
      // Simulate losing the whole response: a different Worker has only D1,
      // not a per-Worker or batch-result cache.
      app = createApp(() => fixture.db);
      expect(first).toMatchObject({ results: [{ status: "created", subscriptionId: expect.any(Number) }, { status: "free_limit_reached" }] });
      expect((await create(client, both)).structuredContent).toEqual(first);
      expect(await readResults()).toEqual([{ id: 1, status: "saved" }, { id: 2, status: "unconfirmed" }]);
      expect(fixture.sqlite.prepare("select count(*) from tracked_subscription where user_id != ?").pluck().get(previewUserId)).toBe(5);
    } finally { await client.close(); }
  });

  it("serves unlocalized discovery, forbids anonymous access and defaults to off", async () => {
    const anonymous = await request(mcpPath, { method: "POST" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toContain(protectedMetadata + mcpPath);
    const metadata = await request(protectedMetadata + mcpPath);
    expect(await metadata.json()).toMatchObject({ resource, authorization_servers: [origin + "/api/auth"], scopes_supported: mcpScopes });
    expect(await (await request(issuerMetadata)).json()).toMatchObject({
      issuer: origin + "/api/auth", client_id_metadata_document_supported: true, token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
    });
    expect((await request(mcpPath, { method: "POST" }, { ...bindings, MCP_ENABLED: undefined })).status).toBe(404);
    expect((await request(issuerMetadata, {}, { ...bindings, MCP_ENABLED: "false" })).status).toBe(404);
  });
  it("rejects an unpinned client/resource and resumes Google's signed login path", async () => {
    const params = authorizeParams();
    params.set("client_id", "https://not-configured.example/client.json");
    expect((await request(oauthPath + "/authorize?" + params)).status).toBe(400);
    expect(fetchDocument).not.toHaveBeenCalled();
    const login = await request(oauthPath + "/authorize?" + authorizeParams(), { headers: { accept: "text/html" } });
    const url = new URL(login.headers.get("location") ?? "/", origin);
    expect(url.pathname).toBe("/mcp-connect/login");
    expect(url.searchParams.has("sig")).toBe(true);
    const google = await json("/api/auth/sign-in/social", { provider: "google", oauth_query: url.search.slice(1) });
    expect(google.status).toBe(200);
    expect(new URL((await google.json() as { url: string }).url).origin).toBe("https://accounts.google.com");
  });
  it("exchanges a PKCE code for a legacy document that declares only none", async () => {
    fetchDocument.mockImplementation(async () => Response.json({
      ...chatGptDocument,
      token_endpoint_auth_methods_supported: undefined,
      token_endpoint_auth_method: "none",
    }));
    await issue(await signup("legacy@example.test"), profileScope);
  });

  it.each<[string, Record<string, unknown>]>([
    ["modern document without none", { token_endpoint_auth_method: "none", token_endpoint_auth_methods_supported: ["private_key_jwt"] }],
    ["malformed method list", { token_endpoint_auth_method: "none", token_endpoint_auth_methods_supported: ["none", null] }],
    ["malformed list type", { token_endpoint_auth_method: "none", token_endpoint_auth_methods_supported: "none" }],
    ["legacy document without none", { token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: undefined }],
    ["incorrect callback", { redirect_uris: ["https://chatgpt.com/connector/oauth/different"] }],
  ])("rejects %s", async (_description, override) => {
    const cookie = await signup("invalid-document@example.test");
    fetchDocument.mockImplementation(async () => Response.json({ ...chatGptDocument, ...override }));
    const response = await request(oauthPath + "/authorize?" + authorizeParams(), {
      headers: { cookie, accept: "text/html" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_client" });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps account A's duplicate private from account B and allows no writes", async () => {
    const a = await connect(await issue(await signup("first@example.test")));
    const b = await connect(await issue(await signup("second@example.test")));
    try {
      // Move the existing fixture row to the first authenticated account.
      fixture.sqlite.prepare("UPDATE tracked_subscription SET user_id = (SELECT id FROM user WHERE email = ?) WHERE user_id = ?")
        .run("first@example.test", previewUserId);
      expect((await a.listTools()).tools.map(({ name }) => name)).toEqual(["get_profile", "preview_subscriptions"]);
      expect((await b.callTool({ name: "get_profile", arguments: {} })).structuredContent).toMatchObject({ email: "second@example.test" });
      const candidate = {
        serviceName: "Example Video", planName: "Standard", amount: 1200,
        cycle: "monthly", currency: "JPY", billingDay: 25, nextBillingDate: "2099-12-25",
      };
      const preview = (client: Client) => client.callTool({ name: "preview_subscriptions", arguments: { subscriptions: [candidate] } });
      expect((await preview(a)).structuredContent).toMatchObject({ candidates: [{ status: "possible_duplicate" }] });
      expect((await preview(b)).structuredContent).toMatchObject({ candidates: [{ status: "ready" }] });
      const extra = await b.callTool({ name: "preview_subscriptions", arguments: { subscriptions: [candidate], userId: previewUserId } });
      expect(extra).toMatchObject({ isError: true });
      expect(await fixture.db.select().from(trackedSubscriptionTable)).toHaveLength(1);
    } finally { await a.close(); await b.close(); }
  });
  it("publishes the OpenAI profile contract and keeps IDs stable across relinking", async () => {
    const owner = await signup("profile-first@example.test");
    const other = await signup("profile-second@example.test");
    const getProfile = async (cookie: string) => {
      const client = await connect(await issue(cookie, profileScope));
      try {
        const { tools } = await client.listTools();
        expect(tools).toHaveLength(1);
        expect(tools[0]).toMatchObject({
          name: "get_profile",
          _meta: {
            "openai/profile": true,
            securitySchemes: [{ type: "oauth2", scopes: [profileScope] }],
          },
          outputSchema: {
            type: "object",
            required: ["id"],
            additionalProperties: false,
            properties: { id: { type: "string", minLength: 1, pattern: "\\S" } },
          },
        });
        const result = await client.callTool({ name: "get_profile", arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          id: expect.stringMatching(/\S/),
          name: expect.any(String),
          email: expect.any(String),
        });
        expect(result.content).toEqual([
          { type: "text", text: JSON.stringify(result.structuredContent) },
        ]);
        return result.structuredContent;
      } finally {
        await client.close();
      }
    };
    const original = await getProfile(owner);
    const distinct = await getProfile(other);
    expect(distinct?.id).not.toBe(original?.id);
    expect(distinct?.email).toBe("profile-second@example.test");
    expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
    await fixture.db.update(user).set({
      name: "Updated display name", email: "profile-renamed@example.test",
    }).where(eq(user.email, "profile-first@example.test"));
    expect(await getProfile(owner)).toEqual({
      id: original?.id, name: "Updated display name", email: "profile-renamed@example.test",
    });
  });
  it("rejects an invalid verifier, wrong audience, expired token and removed scope", async () => {
    const cookie = await signup("limited@example.test");
    expect((await exchange(await grant(cookie, profileScope), "x".repeat(64))).status).toBe(400);
    // Reset the fixture grant to force a fresh consent prompt.
    await json(mcpPath + "/disconnect", {}, cookie);
    const token = await issue(cookie, profileScope);
    const client = await connect(token);
    try { expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(["get_profile"]); }
    finally { await client.close(); }
    await fixture.db.update(oauthAccessToken).set({ scopes: JSON.stringify(["other"]) }).where(eq(oauthAccessToken.clientId, clientId));
    expect((await withToken(token)).status).toBe(403);
    await fixture.db.update(oauthAccessToken).set({ resources: JSON.stringify([origin + "/api/v1"]) });
    expect((await withToken(token)).status).toBe(401);
    await fixture.db.update(oauthAccessToken).set({ resources: JSON.stringify([resource]), expiresAt: new Date(0) });
    expect((await withToken(token)).status).toBe(401);
  });
  it("rechecks the verified staging tester on each tool request", async () => {
    const email = "staging-tester@example.test";
    const token = await issue(await signup(email), profileScope);
    vi.stubEnv("MCP_STAGING_MODE", "true");
    vi.stubEnv("MCP_STAGING_TEST_EMAIL", email);
    expect((await withToken(token)).status).toBe(401);
    await fixture.db.update(user).set({ emailVerified: true }).where(eq(user.email, email));
    expect((await withToken(token)).status).not.toBe(401);
    vi.stubEnv("MCP_STAGING_TEST_EMAIL", "replacement@example.test");
    expect((await withToken(token)).status).toBe(401);
  });
  it("enforces revocation and account-owned disconnect without restoring an old token", async () => {
    const owner = await signup("owner@example.test");
    const other = await signup("other@example.test");
    const token = await issue(owner, previewScope);
    expect((await json(mcpPath + "/disconnect", {}, other)).status).toBe(204);
    expect((await withToken(token)).status).not.toBe(401);
    expect((await form(oauthPath + "/revoke", { token, token_type_hint: "access_token", client_id: clientId })).status).toBe(200);
    expect((await withToken(token)).status).toBe(401);
    expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
    const next = await issue(owner, previewScope);
    expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
    expect((await withToken(next)).status).toBe(401);
    const pendingCode = await grant(owner, previewScope);
    expect((await json(mcpPath + "/disconnect", {}, owner)).status).toBe(204);
    await issue(owner, previewScope);
    expect((await exchange(pendingCode)).status).toBe(400);
    expect((await withToken(next)).status).toBe(401);
  });
});
