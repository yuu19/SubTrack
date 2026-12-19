import { createDb } from "../db";
import { runImportCleanup } from "./cleanup";
import worker from "../index";
import type { Bindings } from "../request-context";
import { isMcpStagingRequest } from "./staging-policy";

// Never dispatch the application's notifications or trial emails in staging.
export default {
  scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    if (env.MCP_STAGING_MODE !== "true" || !env.DB || env.MCP_IMPORT_CLEANUP_ENABLED !== "true") return;
    ctx.waitUntil(runImportCleanup(createDb(env.DB)));
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    if (
      env.MCP_STAGING_MODE !== "true" ||
      !env.MCP_STAGING_TEST_EMAIL ||
      !env.DB ||
      !env.kv ||
      !isMcpStagingRequest(request, env.MCP_ORIGIN, env.MCP_WRITE_ENABLED === "true")
    ) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return worker.fetch(request, env, ctx);
  },
};
