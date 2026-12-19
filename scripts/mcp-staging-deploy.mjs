import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configName, databaseName, kvName, writeStageConfigs } from "./mcp-staging-config.mjs";

const directory = await mkdtemp(join(tmpdir(), "subtrack-mcp-staging-"));
const app = (location, args, { capture = false } = {}) => {
  const child = spawnSync("pnpm", ["--dir", "apps/" + location, "exec", ...args], {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (child.status !== 0) throw new Error("Staging " + location + " command failed: " + args.slice(0, 3).join(" "));
  return child.stdout;
};
const wrangler = (location, args, options) => app(location, ["wrangler", ...args, "--config", configName], options);
const d1query = (query) => {
  const raw = wrangler("api", ["d1", "execute", "DB", "--remote", "--json", "--command", query], { capture: true });
  const json = JSON.parse(raw);
  if (!Array.isArray(json) || json.length !== 1 || json[0].success !== true || !Array.isArray(json[0].results)) {
    throw new Error("Unrecognized D1 preflight response");
  }
  return json[0].results;
};

try {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.MCP_STAGING_CONFIRM !== "true") {
    throw new Error("Only the acknowledged manual staging workflow may deploy this environment");
  }
  const config = await writeStageConfigs(process.env);
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const email = process.env.MCP_STAGING_TEST_EMAIL?.trim();
  const googleId = process.env.GOOGLE_CLIENT_ID;
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET;
  const authSecret = process.env.BETTER_AUTH_SECRET;
  if (!token || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? "") ||
      !googleId?.endsWith(".apps.googleusercontent.com") || !googleSecret || !authSecret || authSecret.length < 32) {
    throw new Error("Set the dedicated Cloudflare and Google OAuth staging secrets before deploying");
  }

  const root = "https://api.cloudflare.com/client/v4/accounts/" + config.api.account_id;
  async function resource(path) {
    const response = await fetch(root + path, {
      redirect: "error", headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error("Cloudflare resource preflight failed (HTTP " + response.status + ")");
    const data = await response.json();
    if (!data.success || !data.result) throw new Error("Cloudflare resource preflight returned no result");
    return data.result;
  }
  const [database, kv] = await Promise.all([
    resource("/d1/database/" + config.api.d1_databases[0].database_id),
    resource("/storage/kv/namespaces/" + config.api.kv_namespaces[0].id),
  ]);
  if (database.name !== databaseName || kv.title !== kvName) throw new Error("Resources must use the dedicated staging names");

  const tables = d1query("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'");
  const marker = tables.some(({ name }) => name === "__subtrack_mcp_stage");
  if (tables.length === 0) {
    const sql = app("api", ["node", "--import", "tsx", "scripts/mcp-staging-schema.ts"], { capture: true });
    const path = join(directory, "stage-schema.sql");
    await writeFile(path, sql, { mode: 0o600 });
    wrangler("api", ["d1", "execute", "DB", "--remote", "--yes", "--file", path]);
  } else if (!marker) {
    throw new Error("Refusing to initialize a nonempty D1 database without the staging marker");
  }
  const versions = d1query("SELECT version FROM __subtrack_mcp_stage");
  const objects = d1query("SELECT name FROM sqlite_schema WHERE name IN ('user','session','tracked_subscription','oauth_access_token','oauth_consent','oauth_revoke_on_disconnect')");
  if (versions.length !== 1 || versions[0].version !== 1 || objects.length !== 6) {
    throw new Error("Staging schema preflight failed; no deployment was started");
  }

  const write = config.api.vars.MCP_WRITE_ENABLED === "true";
  const importObjects = d1query("SELECT name FROM sqlite_schema WHERE name IN ('mcp_import_batch','mcp_import_code_grant','mcp_import_bind_code','mcp_import_check_code_before_token','mcp_import_invalidate_on_downgrade')").length;
  if (!write && importObjects === 0) {
    // A legacy read-only installation has no import data to expire.
    await writeStageConfigs({ ...process.env, STAGE_LEGACY_READ_ONLY: "true" });
  } else if (importObjects !== 5) {
    throw new Error("Staging import schema 0034 missing or incomplete; no deployment was started");
  }

  const secretsPath = join(directory, "stage-secrets.json");
  await writeFile(secretsPath, JSON.stringify({
    MCP_STAGING_TEST_EMAIL: email,
    GOOGLE_CLIENT_ID: googleId,
    GOOGLE_CLIENT_SECRET: googleSecret,
    BETTER_AUTH_SECRET: authSecret,
  }), { mode: 0o600 });

  // The repo-pinned Wrangler uses secret bulk. The API is private and the
  // staging entry fails closed until its tester secret is configured.
  wrangler("api", ["deploy"]);
  wrangler("api", ["secret", "bulk", secretsPath]);
  wrangler("web", ["deploy"]);
  const request = (path) => fetch(config.origin + path, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  const [metadata, anonymous, signup] = await Promise.all([
    request("/.well-known/oauth-protected-resource/api/mcp"),
    request("/api/mcp"),
    request("/api/auth/sign-up/email"),
  ]);
  const discovery = metadata.ok ? await metadata.json() : null;
  if (discovery?.resource !== config.origin + "/api/mcp" ||
      Boolean(discovery?.scopes_supported?.includes("mcp:create")) !== write ||
      anonymous.status !== 401 || signup.status !== 404) {
    throw new Error(`Staging HTTP smoke failed (discovery ${metadata.status}, anonymous ${anonymous.status}, signup ${signup.status})`);
  }
  const message = (write ? "Approval-gated staging MCP: " : "Read-only staging MCP: ") + config.origin + "/api/mcp";
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n\nGoogle OAuth and ChatGPT login are not exercised by this workflow.\n");
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
