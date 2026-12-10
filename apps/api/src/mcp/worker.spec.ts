import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { oauthAccessToken, trackedSubscriptionTable, user } from "../db/schema";
import type { Bindings } from "../request-context";
import { createPreviewFixture, previewUserId } from "./preview-fixture";
import { issuerMetadata, mcpPath, mcpScopes, previewScope, profileScope, protectedMetadata } from "./oauth";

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
  function request(path: string, init: RequestInit = {}, env = bindings) {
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
  async function grant(cookie: string, scope?: string) {
    const response = await request(oauthPath + "/authorize?" + authorizeParams(scope), { headers: { cookie, accept: "text/html" } });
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
