import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { buildStageConfigs, databaseName } from "./mcp-staging-config.mjs";
import { stageClient } from "./mcp-staging-client.mjs";

export async function liveSettings(env, request = fetch, login) {
  assert.ok(
    env.STAGE_E2E_ENABLED === "true" &&
      (env.STAGE_E2E_SESSION || login) &&
      env.STAGE_E2E_USER_ID &&
      env.CLOUDFLARE_API_TOKEN &&
      env.MCP_STAGING_TEST_EMAIL,
    "Missing dedicated staging test settings",
  );

  const { origin, api } = buildStageConfigs(
    env,
    await readFile(
      new URL("../apps/api/wrangler.toml", import.meta.url),
      "utf8",
    ),
  );
  assert.ok(
    origin === env.STAGE_E2E_ORIGIN,
    "Staging origin must match the session",
  );
  const apiToken = env.CLOUDFLARE_API_TOKEN;
  const base =
    "https://api.cloudflare.com/client/v4/accounts/" +
    api.account_id +
    "/d1/database/" +
    api.d1_databases[0].database_id;
  async function cloudflare(body) {
    const response = await request(base + (body ? "/query" : ""), {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: "Bearer " + apiToken,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    assert.ok(response.ok, "D1 request failed");
    const data = await response.json();
    assert.ok(data.success, "Cloudflare rejected staging request");
    return data.result;
  }
  assert.equal((await cloudflare()).name, databaseName);
  const query = async (sql, ...params) => {
    const [result] = await cloudflare({ sql, params });
    assert.ok(
      result?.success && Array.isArray(result.results),
      "Invalid D1 response",
    );
    return result.results;
  };
  assert.deepEqual(await query("select version from __subtrack_mcp_stage"), [
    { version: 1 },
  ]);
  const userId = env.STAGE_E2E_USER_ID;
  const accounts = await query(
    "select 1 as ok from user u where u.id=? and lower(u.email)=lower(?) and u.email_verified=1 and exists(select 1 from user_entitlement where user_id=u.id and key='premium_lifetime' and revoked_at is null)",
    userId,
    env.MCP_STAGING_TEST_EMAIL,
  );
  assert.equal(
    accounts.length,
    1,
    "Use the verified dedicated Premium staging account",
  );
  const get = (path, init = {}) => {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    return request(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
  };

  const metadata = await get("/.well-known/oauth-protected-resource/api/mcp");
  const discovery = await metadata.json();
  assert.ok(
    metadata.ok &&
      discovery.resource === origin + "/api/mcp" &&
      discovery.scopes_supported.includes("mcp:create"),
    "Write preview unavailable",
  );
  const sessionValue = env.STAGE_E2E_SESSION || (await login(origin));
  assert.ok(
    sessionValue && !/[;\s]/.test(sessionValue),
    "Expected a single staging session value",
  );
  const cookie = "__Secure-better-auth.session_token=" + sessionValue;
  const session = await get("/api/auth/get-session", { headers: { cookie } });
  const identity = session.ok && (await session.json());
  assert.ok(
    identity?.user?.id === userId,
    "Sign in again with the dedicated staging Google account",
  );
  const expiry = identity.session?.expiresAt;
  assert.ok(
    typeof expiry === "string" &&
      Date.parse(expiry) >= Date.now() + 100 * 60_000,
    "Refresh the staging session (at least 100 minutes required)",
  );
  const clientId = api.vars.MCP_CLIENT_ID;
  return {
    origin,
    get,
    cookie,
    sessionValue,
    query,
    userId,
    clientId,
    redirectUri: api.vars.MCP_REDIRECT_URI,
  };
}

export async function observeExpiry(
  { get, cookie, query, userId },
  batch,
  now = Date.now,
  wait = sleep,
) {
  const expires = Date.parse(batch.expiresAt);
  const remaining = expires - now();
  assert.ok(
    remaining > 840000 && remaining <= 930000,
    "Expected a fresh 15 minute link",
  );
  const link = () =>
    get("/mcp-connect/import/" + batch.batchId, {
      headers: { cookie, accept: "text/html" },
    });
  const exists = async () =>
    (
      await query(
        "select 1 from mcp_import_batch where id=? and user_id=?",
        batch.batchId,
        userId,
      )
    ).length === 1;
  assert.ok(await exists());
  assert.equal((await link()).status, 200);
  await wait(expires - now() + 5000);
  assert.equal((await link()).status, 404);
  const scheduled = new Date(expires);
  scheduled.setUTCMinutes(15, 0, 0);
  if (+scheduled <= expires) scheduled.setUTCHours(scheduled.getUTCHours() + 1);
  if (now() + 5000 < +scheduled) {
    assert.ok(await exists(), "Batch disappeared before the scheduled cleanup");
  }
  if (now() < +scheduled) await wait(+scheduled - now() + 5000);
  while (await exists()) {
    assert.ok(
      now() < +scheduled + 600000,
      "Scheduled cleanup did not remove the batch",
    );
    await wait(30000);
  }
  // A disconnect also cascades to drafts. Require the original grant to survive.
  assert.equal(
    (
      await query(
        "select 1 from oauth_consent where id=? and user_id=?",
        batch.grantId,
        userId,
      )
    ).length,
    1,
  );
}

export async function runLive(settings, ui, mark, observe = observeExpiry) {
  const { get, cookie, origin, userId, query, clientId } = settings;
  const { authorize, invoke } = stageClient(settings);
  const connection = async () => {
    const response = await get("/api/mcp/connection", { headers: { cookie } });
    assert.equal(response.status, 200);
    return (await response.json()).status;
  };
  mark("checking-connection");
  const initial = await connection();
  if (initial === "connected" || initial === "reconnect_required") {
    mark(initial === "connected" ? "existing-connection" : "reconnect-required");
  }
  assert.equal(
    initial,
    "disconnected",
    "Refusing to change an existing connection",
  );
  const prefix = "MCP-QA-" + randomUUID().slice(0, 12) + "-";
  const subscriptions = Array.from({ length: 20 }, (_, i) => ({
    serviceName: prefix + (i + 1),
    currency: "JPY",
    amount: 1000 + i,
    cycle: "monthly",
    nextBillingDate: "2099-01-15",
    billingDay: 15,
  }));
  let grantId,
    keys = [];
  const grant = async () =>
    (
      await query(
        "select id from oauth_consent where user_id=? and client_id=?",
        userId,
        clientId,
      )
    )[0]?.id;
  // Never disconnect another client session or discard a foreign draft.
  let codeHash;
  async function exclusiveGrant() {
    const other = await query(
      `select 1 from oauth_access_token
         where user_id=? and client_id=? and authorization_code_id is not ?
           and revoked is null and expires_at>unixepoch()*1000
       union all select 1 from mcp_import_code_grant
         where grant_id=? and code_hash<>? and expires_at>unixepoch()*1000
       union all select 1 from mcp_import_batch
         where user_id=? and grant_id=?
           and json_extract(candidates,'$[0].input.serviceName') not glob ?
       limit 1`,
      userId,
      clientId,
      codeHash,
      grantId,
      codeHash,
      userId,
      grantId,
      prefix + "*",
    );
    assert.ok(
      !other.length && (await grant()) === grantId,
      "Another client is using this account",
    );
  }
  async function cleanRows() {
    if (!keys.length) return;
    await query(
      "delete from tracked_subscription where user_id=? and service_name glob ? and create_idempotency_key in (select value from json_each(?))",
      userId,
      prefix + "*",
      JSON.stringify(keys),
    );
    await query(
      "delete from subscription_create_key where user_id=? and key in (select value from json_each(?)) and not exists(select 1 from tracked_subscription where user_id=? and create_idempotency_key=subscription_create_key.key)",
      userId,
      JSON.stringify(keys),
      userId,
    );
    assert.equal(
      (
        await query(
          "select 1 from tracked_subscription where user_id=? and create_idempotency_key in (select value from json_each(?))",
          userId,
          JSON.stringify(keys),
        )
      ).length,
      0,
    );
    keys = [];
  }
  const connect = async () => {
    mark("checking-grant");
    const existing = await grant();
    if (existing) mark("existing-grant");
    assert.ok(!existing, "Existing grant in staging D1");
    mark("authorizing");
    // Migration 0034 consumes the code binding on exchange. Capture it first
    // so even a lost token response can be cleaned up without guessing ownership.
    const token = await authorize(async (code) => {
      mark("checking-code-binding");
      const prefix = "subtrack-mcp:authorization_code:";
      codeHash = prefix + createHash("sha256").update(prefix + code).digest("hex");
      const [binding] = await query(
        `select g.id from oauth_consent g
         join mcp_import_code_grant k on k.grant_id=g.id
         where g.user_id=? and g.client_id=? and k.code_hash=?`,
        userId,
        clientId,
        codeHash,
      );
      assert.ok(binding?.id, "Missing staging code binding");
      grantId = binding.id;
      mark("exchanging-token");
    });
    mark("checking-profile");
    assert.ok(
      (await invoke(token, "get_profile", {})).id === userId,
      "Unexpected MCP user",
    );
    return token;
  };
  const prepare = async (token, items) => {
    const batch = await invoke(token, "prepare_subscription_import", {
      subscriptions: items,
    });
    assert.ok(
      /^[0-9a-f-]{36}$/.test(batch.batchId) &&
        batch.approvalUrl === origin + "/mcp-connect/import/" + batch.batchId,
      "Invalid approval URL",
    );
    const review = await get("/api/mcp/import/" + batch.batchId, {
      headers: { cookie },
    });
    assert.ok(
      review.ok && (await review.json()).staging === true,
      "Expected staging approval page",
    );
    return batch;
  };
  try {
    const token = await connect();
    mark("previewing");
    const preview = await invoke(token, "preview_subscriptions", {
      subscriptions,
    });
    assert.ok(
      preview.candidates.length === 20 &&
        preview.candidates.every((row) => row.status === "ready"),
    );
    mark("preparing-import");
    const { batchId } = await prepare(token, subscriptions);
    const create = () => invoke(token, "create_subscriptions", { batchId });
    assert.equal((await create()).status, "approval_required");
    mark("approving-mobile");
    const opened = performance.now();
    await ui.approve(batchId);
    mark("mobile-approval-ms", Math.round(performance.now() - opened));
    keys = subscriptions.map((_, i) =>
      createHash("sha256")
        .update("mcp-import:" + batchId + ":" + (i + 1))
        .digest("hex"),
    );
    const start = performance.now();
    const result = await create();
    mark("create-ms", Math.round(performance.now() - start));
    assert.ok(
      result.results?.length === 20 &&
        result.results.every((row) => row.status === "created"),
      "Expected 20 created subscriptions",
    );
    assert.deepEqual(await create(), result);
    await ui.results();
    const rows = await query(
      "select id,service_name,amount,currency,cycle,billing_day,first_scheduled_billing_date,create_idempotency_key from tracked_subscription where user_id=? and service_name glob ?",
      userId,
      prefix + "*",
    );
    assert.equal(rows.length, 20);
    for (const [i, item] of subscriptions.entries()) {
      const row = rows.find(
        (row) => row.id === result.results[i].subscriptionId,
      );
      assert.ok(
        row &&
          row.service_name === item.serviceName &&
          row.amount === item.amount &&
          row.currency === item.currency &&
          row.cycle === item.cycle &&
          row.billing_day === 15 &&
          row.first_scheduled_billing_date === item.nextBillingDate &&
          row.create_idempotency_key === keys[i],
        "D1 mismatch",
      );
    }
    mark("registered-and-replayed", rows.length);
    await exclusiveGrant();
    await ui.disconnect();
    assert.equal(await connection(), "disconnected");
    await invoke(token, "create_subscriptions", { batchId }, 401);
    grantId = undefined;
    mark("revoked");
    const fresh = await connect();
    assert.equal(
      (await invoke(fresh, "create_subscriptions", { batchId })).status,
      "batch_unavailable",
    );
    await invoke(token, "get_profile", {}, 401);
    mark("reauthorized");
    await cleanRows();
    const draft = await prepare(fresh, [
      { ...subscriptions[0], serviceName: prefix + "expiry" },
    ]);
    mark("waiting-for-expiry-and-cron");
    await observe(settings, { ...draft, grantId });
    await invoke(fresh, "get_profile", {}, 401);
    mark("expired-and-purged");
  } catch (error) {
    mark("scenario-failed");
    throw error;
  } finally {
    // Test names alone never authorize deletion. Match the run's hashed receipts as well.
    try {
      await cleanRows();
    } finally {
      if (grantId && (await grant()) === grantId) {
        await exclusiveGrant();
        const response = await get("/api/mcp/disconnect", {
          method: "POST",
          headers: { cookie, origin },
        });
        assert.equal(response.status, 204);
      }
    }
    mark("cleanup");
  }
}
