import test from "node:test";
import assert from "node:assert/strict";
import { liveSettings, observeExpiry, runLive } from "./mcp-staging-live.mjs";
import { databaseName } from "./mcp-staging-config.mjs";

const env = {
  STAGE_E2E_ENABLED: "true",
  STAGE_E2E_SESSION: "synthetic",
  STAGE_E2E_USER_ID: "fixture",
  STAGE_E2E_ORIGIN: "https://subtrack-mcp-staging-web.example.workers.dev",
  STAGE_CF_ACCOUNT_ID: "1".repeat(32),
  STAGE_D1_ID: "11111111-1111-4111-8111-111111111111",
  STAGE_KV_ID: "2".repeat(32),
  STAGE_WORKERS_SUBDOMAIN: "example",
  CLOUDFLARE_API_TOKEN: "fixture",
  MCP_STAGING_TEST_EMAIL: "fixture@example.test",
};

test("live runner requires opt-in and a pinned session origin before network access", async () => {
  let called = false;
  for (const patch of [
    { STAGE_E2E_ENABLED: "false" },
    { STAGE_E2E_SESSION: "" },
    { STAGE_WORKERS_SUBDOMAIN: "other" },
    { STAGE_E2E_ORIGIN: "https://subtracknotify.com" },
  ]) {
    await assert.rejects(
      liveSettings({ ...env, ...patch }, async () => {
        called = true;
      }),
    );
  }
  assert.equal(called, false);
});

function preflight(expiresAt) {
  return [
    { success: true, result: { name: databaseName } },
    { success: true, result: [{ success: true, results: [{ version: 1 }] }] },
    { success: true, result: [{ success: true, results: [{ ok: 1 }] }] },
    {
      resource: env.STAGE_E2E_ORIGIN + "/api/mcp",
      scopes_supported: ["mcp:create"],
    },
    { user: { id: "fixture" }, session: { expiresAt } },
  ];
}

test("requires at least 100 minutes of session lifetime before consent", async (t) => {
  const now = Date.UTC(2026, 0, 1);
  t.mock.method(Date, "now", () => now);
  const expiry = (ms) => new Date(now + ms).toISOString();
  for (const value of [undefined, "invalid", expiry(60_000), expiry(5_999_999)]) {
    const responses = preflight(value);
    await assert.rejects(
      liveSettings(env, async () => Response.json(responses.shift())),
      /100 minutes/,
    );
  }
  const responses = preflight(expiry(6_000_000));
  await liveSettings(env, async () => Response.json(responses.shift()));
});

test("refuses a different D1, missing marker, wrong account or mismatched session before OAuth", async () => {
  for (const stop of [0, 1, 2, 3, 4]) {
    let calls = 0;
    const responses = preflight(new Date(Date.now() + 7_200_000).toISOString());
    responses[stop] = [
      { success: true, result: { name: "wrong" } },
      { success: true, result: [{ success: true, results: [] }] },
      { success: true, result: [{ success: true, results: [] }] },
      { resource: env.STAGE_E2E_ORIGIN + "/api/mcp", scopes_supported: [] },
      { user: { id: "different" } },
    ][stop];
    await assert.rejects(
      liveSettings(env, async (url, init) => {
        assert.equal(init.headers?.cookie !== undefined, calls === 4);
        return Response.json(responses[calls++]);
      }),
    );
    assert.equal(calls, stop + 1);
  }
});

test("never revokes or reuses an existing connection", async () => {
  for (const [status, expected] of [
    ["connected", "existing-connection"],
    ["reconnect_required", "reconnect-required"],
    ["unknown-private-value", undefined],
  ]) {
    const steps = [];
    let calls = 0;
    await assert.rejects(
      runLive(
        {
          get: async () => {
            calls++;
            return Response.json({ status });
          },
        },
        {},
        (step) => steps.push(step),
      ),
      /existing connection/,
    );
    assert.equal(calls, 1);
    assert.deepEqual(steps, ["checking-connection", expected].filter(Boolean));
  }
});

test("a missing cron, early deletion or revoked grant cannot pass the hourly check", async () => {
  for (const mode of ["ok", "missing", "early", "revoked"]) {
    let now = Date.UTC(2026, 0, 1, 12, 59);
    const expires = now + 900000;
    const scheduled = Date.UTC(2026, 0, 1, 13, 15);
    const check = observeExpiry(
      {
        get: async () =>
          new Response(null, { status: now >= expires ? 404 : 200 }),
        query: async (sql) => {
          if (sql.includes("oauth_consent"))
            return mode === "revoked" ? [] : [{}];
          return now < (mode === "early" ? expires : scheduled) ||
            mode === "missing"
            ? [{}]
            : [];
        },
      },
      { batchId: "test", expiresAt: new Date(expires).toISOString() },
      () => now,
      async (ms) => {
        now += ms;
      },
    );
    if (mode === "ok") await check;
    else await assert.rejects(check);
  }
});
