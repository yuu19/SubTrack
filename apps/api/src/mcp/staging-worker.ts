import worker from "../index";
import type { Bindings } from "../request-context";
import { isMcpStagingRequest } from "./staging-policy";

// Deliberately no scheduled handler and no application mutation routes.
export default {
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
