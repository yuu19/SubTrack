import assert from "node:assert/strict";
import test from "node:test";
import { apiName, buildStageConfigs, databaseName, webName } from "./mcp-staging-config.mjs";

export const fixtureSettings = {
  STAGE_CF_ACCOUNT_ID: "1".repeat(32),
  STAGE_D1_ID: "11111111-1111-4111-8111-111111111111",
  STAGE_KV_ID: "2".repeat(32),
  STAGE_WORKERS_SUBDOMAIN: "isolated-preview",
};
const prodDb = "44444444-4444-4444-4444-444444444444";
const prodKv = "5".repeat(32);
const production = `database_id = "${prodDb}"\nid = "${prodKv}"`;

test("binds only the dedicated staging resources with cleanup only, no public API, R2 or Stripe", () => {
  const { web, api, origin } = buildStageConfigs(fixtureSettings, production);
  assert.equal(web.name, webName);
  assert.deepEqual(web.services, [{ binding: "API", service: apiName }]);
  assert.equal(origin, "https://subtrack-mcp-staging-web.isolated-preview.workers.dev");
  assert.equal(api.vars.MCP_ORIGIN, origin);
  assert.equal(api.vars.CRON_ENABLED, "false");
  assert.equal(api.vars.E2E_AUTH_DISABLE_STRIPE, "true");
  assert.equal(api.workers_dev, false);
  assert.deepEqual(api.triggers, { crons: ["15 * * * *"] });
  assert.equal(api.vars.MCP_IMPORT_CLEANUP_ENABLED, "true");
  assert.equal(api.vars.MCP_WRITE_ENABLED, "false");
  assert.equal(api.r2_buckets, undefined);
  assert.equal(api.d1_databases[0].database_name, databaseName);
});

test("keeps cleanup after disabling writes, except on legacy databases without import tables", () => {
  const legacy = { ...fixtureSettings, STAGE_LEGACY_READ_ONLY: "true" };
  assert.deepEqual(buildStageConfigs(legacy, production).api.triggers.crons, []);
  assert.throws(() => buildStageConfigs({ ...legacy, STAGE_MCP_WRITE_ENABLED: "true" }, production));
  const write = buildStageConfigs({ ...fixtureSettings, STAGE_MCP_WRITE_ENABLED: "true" }, production);
  assert.equal(write.api.vars.MCP_IMPORT_CLEANUP_ENABLED, "true");
});

test("rejects production bindings, non-workers.dev URL fragments and mismatched CIMD callbacks", () => {
  for (const overrides of [
    { STAGE_D1_ID: prodDb },
    { STAGE_KV_ID: prodKv },
    { STAGE_WORKERS_SUBDOMAIN: "subtracknotify.com/anything" },
    { STAGE_MCP_CLIENT_ID: "https://chatgpt.com/oauth/reference/client.json" },
    { STAGE_MCP_REDIRECT_URI: "https://example.test/callback" },
  ]) assert.throws(() => buildStageConfigs({ ...fixtureSettings, ...overrides }, production));
});

test("optionally accepts a pinned callback-ID pair from ChatGPT", () => {
  const client = "https://chatgpt.com/oauth/reference/client.json";
  const callback = "https://chatgpt.com/connector/oauth/reference";
  const { api } = buildStageConfigs({
    ...fixtureSettings, STAGE_MCP_CLIENT_ID: client, STAGE_MCP_REDIRECT_URI: callback,
  }, production);
  assert.equal(api.vars.MCP_CLIENT_ID, client);
  assert.equal(api.vars.MCP_REDIRECT_URI, callback);
});
