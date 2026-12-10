import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configName, writeStageConfigs } from "./mcp-staging-config.mjs";

const root = await mkdtemp(join(tmpdir(), "subtrack-mcp-stage-dry-run-"));
const run = (area, args, options = {}) => {
  const child = spawnSync("pnpm", ["--dir", "apps/" + area, "exec", ...args], {
    encoding: "utf8", stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    env: { ...process.env, ...options.env },
  });
  if (child.status !== 0) throw new Error("Failed local staging validation: " + args[0]);
  return child.stdout;
};

try {
  await writeStageConfigs({
    STAGE_CF_ACCOUNT_ID: "1".repeat(32),
    STAGE_D1_ID: "11111111-1111-4111-8111-111111111111",
    STAGE_KV_ID: "2".repeat(32),
    STAGE_WORKERS_SUBDOMAIN: "isolated-preview",
  });
  const schema = join(root, "schema.sql");
  await writeFile(schema, run("api", ["node", "--import", "tsx", "scripts/mcp-staging-schema.ts"], { capture: true }));
  for (const area of ["api", "web"]) {
    run(area, ["wrangler", "deploy", "--dry-run", "--config", configName, "--outdir", join(root, area)]);
  }
  run("web", ["node", "--test", "tests/mcp-staging.test.mjs"], {
    env: { MCP_STAGE_TEST_ROOT: root, MCP_STAGE_TEST_SCHEMA: schema },
  });
} finally {
  await rm(root, { recursive: true, force: true });
}
