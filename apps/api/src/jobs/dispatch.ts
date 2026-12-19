import { runImportCleanup } from "../mcp/cleanup";
import { createDb } from "../db";
import type { Bindings } from "../request-context";
import {
  dispatchSubscriptionNotifications,
  dispatchTrialEndingEmails,
} from "../services/notifications";

export async function runScheduled(
  controller: ScheduledController,
  env: Bindings,
) {
  const db = createDb(env.DB);
  const jobs = await Promise.allSettled([
    dispatchSubscriptionNotifications(db),
    dispatchTrialEndingEmails(db),
    env.MCP_IMPORT_CLEANUP_ENABLED === "true" && runImportCleanup(db),
  ]);
  // Keep the Worker alive for every independent job, even if one rejects early.
  const [push, trial] = jobs;
  if (push.status === "fulfilled" && trial.status === "fulfilled") {
    console.log("[cron]", controller.cron, { push: push.value, trial: trial.value });
  }
  for (const job of jobs) {
    if (job.status === "rejected") throw job.reason;
  }
}
