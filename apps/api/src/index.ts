import { readMaintenance } from "@subtrack/schemas/maintenance";
import * as Sentry from "@sentry/cloudflare";
import { createApp } from "./app";
import type { Bindings } from "./request-context";
import { runScheduled } from "./jobs/dispatch";
import {
  apiSentryOptions,
  captureApiError,
  captureApiFailureResponse,
  tagApiRequest,
} from "./observability";

type WorkerBindings = Bindings;
const app = createApp(undefined, captureApiError);

const worker = {
  async fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext) {
    if (env.SENTRY_DSN) tagApiRequest(request);
    const response = await app.fetch(request, env, ctx);
    if (env.SENTRY_DSN) captureApiFailureResponse(response, request);
    return response;
  },
  scheduled(
    controller: ScheduledController,
    env: WorkerBindings,
    ctx: ExecutionContext,
  ) {
    if (env.CRON_ENABLED !== "true") return;
    ctx.waitUntil(
      (async () => {
        if ((await readMaintenance(env.kv)).pauseBackground) {
          console.log("[cron]", controller.cron, "maintenance: dispatch paused");
          return;
        }
        await runScheduled(controller, env);
      })().catch(async (error: unknown) => {
        if (env.SENTRY_DSN) {
          captureApiError(error);
          await Sentry.flush(2000);
        }
        throw error;
      }),
    );
  },
};

// The SDK instruments the Worker only when its runtime secret is configured.
const instrumented = Sentry.withSentry<
  WorkerBindings,
  unknown,
  unknown,
  typeof worker
>(apiSentryOptions, { ...worker });

export default {
  fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext) {
    return (env.SENTRY_DSN ? instrumented : worker).fetch(request, env, ctx);
  },
  scheduled(
    controller: ScheduledController,
    env: WorkerBindings,
    ctx: ExecutionContext,
  ) {
    return (env.SENTRY_DSN ? instrumented : worker).scheduled(
      controller,
      env,
      ctx,
    );
  },
};
