import { app } from "./app";
import type { Bindings } from "./request-context";
import { runScheduled } from "./jobs/dispatch";

export default {
  fetch: app.fetch,
  scheduled(
    controller: ScheduledController,
    env: Bindings,
    ctx: ExecutionContext,
  ) {
    if (env.CRON_ENABLED === "true")
      ctx.waitUntil(runScheduled(controller, env));
  },
};
