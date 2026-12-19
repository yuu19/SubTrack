import { readFile, writeFile } from "node:fs/promises";

export const webName = "subtrack-mcp-staging-web";
export const apiName = "subtrack-mcp-staging-api";
export const databaseName = "subtrack-mcp-staging-db";
export const kvName = "subtrack-mcp-staging-kv";
export const configName = "wrangler.mcp-stage.generated.json";

const clientDefault = "https://chatgpt.com/oauth/client.json";
const callbackDefault = "https://chatgpt.com/connector_platform_oauth_redirect";
const apiRoot = new URL("../apps/api/", import.meta.url);
const webRoot = new URL("../apps/web/", import.meta.url);
const accountPattern = /^[a-f0-9]{32}$/i;
const databasePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function buildStageConfigs(env, productionApiToml) {
  function valid(name, pattern) {
    const value = env[name]?.trim();
    if (!value || !pattern.test(value)) throw new Error("Missing or invalid staging setting: " + name);
    return value.toLowerCase();
  }

  const account = valid("STAGE_CF_ACCOUNT_ID", accountPattern);
  const d1 = valid("STAGE_D1_ID", databasePattern);
  const kv = valid("STAGE_KV_ID", accountPattern);
  const subdomain = valid("STAGE_WORKERS_SUBDOMAIN", /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
  const ids = new Set(Array.from(productionApiToml.toLowerCase().matchAll(/["']([a-f0-9-]{32,36})["']/g), ([, id]) => id));
  if (ids.has(d1) || ids.has(kv)) throw new Error("Staging must not use a production binding ID");
  const origin = "https://" + webName + "." + subdomain + ".workers.dev";

  if (env.STAGE_LEGACY_READ_ONLY === "true" && env.STAGE_MCP_WRITE_ENABLED === "true")
    throw new Error("Write preview requires scheduled cleanup");
  const client = env.STAGE_MCP_CLIENT_ID?.trim() || clientDefault;
  const callback = env.STAGE_MCP_REDIRECT_URI?.trim() || callbackDefault;
  const customId = client.match(/^https:\/\/chatgpt\.com\/oauth\/([A-Za-z0-9_-]+)\/client\.json$/)?.[1];
  const expectedCallback = customId ? "https://chatgpt.com/connector/oauth/" + customId : callbackDefault;
  if ((client !== clientDefault && !customId) || callback !== expectedCallback) {
    throw new Error("Use a matching pair of ChatGPT CIMD and callback URLs");
  }

  const common = {
    account_id: account,
    compatibility_date: "2025-11-30",
    compatibility_flags: ["nodejs_compat"],
    preview_urls: false,
    observability: { enabled: false },
  };
  return {
    origin,
    api: {
      ...common,
      name: apiName,
      main: "src/mcp/staging-worker.ts",
      workers_dev: false,
      triggers: { crons: env.STAGE_LEGACY_READ_ONLY === "true" ? [] : ["15 * * * *"] },
      vars: {
        CRON_ENABLED: "false",
        MCP_ENABLED: "true",
        MCP_IMPORT_CLEANUP_ENABLED: env.STAGE_LEGACY_READ_ONLY === "true" ? "false" : "true",
        MCP_WRITE_ENABLED: env.STAGE_MCP_WRITE_ENABLED === "true" ? "true" : "false",
        MCP_STAGING_MODE: "true",
        E2E_AUTH_DISABLE_STRIPE: "true",
        AI_IMAGE_ENABLED: "false",
        AI_EMAIL_ENABLED: "false",
        BETTER_AUTH_URL: origin,
        MCP_ORIGIN: origin,
        MCP_CLIENT_ID: client,
        MCP_REDIRECT_URI: callback,
      },
      d1_databases: [{ binding: "DB", database_id: d1, database_name: databaseName }],
      kv_namespaces: [{ binding: "kv", id: kv }],
    },
    web: {
      ...common,
      name: webName,
      main: ".svelte-kit/cloudflare/_worker.js",
      workers_dev: true,
      assets: { binding: "ASSETS", directory: ".svelte-kit/cloudflare" },
      services: [{ binding: "API", service: apiName }],
    },
  };
}

export async function writeStageConfigs(env) {
  const production = await readFile(new URL("wrangler.toml", apiRoot), "utf8");
  const config = buildStageConfigs(env, production);
  await Promise.all([
    writeFile(new URL(configName, apiRoot), JSON.stringify(config.api, null, 2) + "\n"),
    writeFile(new URL(configName, webRoot), JSON.stringify(config.web, null, 2) + "\n"),
  ]);
  return config;
}
