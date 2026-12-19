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
  const [push, trial] = await Promise.all([
    dispatchSubscriptionNotifications(db),
    dispatchTrialEndingEmails(db),
    env.MCP_IMPORT_CLEANUP_ENABLED === "true" && runImportCleanup(db),
  ]);
  console.log("[cron]", controller.cron, { push, trial });
}
