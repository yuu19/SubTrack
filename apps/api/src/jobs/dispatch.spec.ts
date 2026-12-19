import { expect, it, vi } from "vitest";
import type { Bindings } from "../request-context";
import { runScheduled } from "./dispatch";
import { runImportCleanup } from "../mcp/cleanup";
import { dispatchSubscriptionNotifications } from "../services/notifications";

vi.mock("../db", () => ({ createDb: () => ({}) }));
vi.mock("../services/notifications", () => ({
  dispatchSubscriptionNotifications: vi.fn(),
  dispatchTrialEndingEmails: vi.fn(),
}));
vi.mock("../mcp/cleanup", () => ({ runImportCleanup: vi.fn() }));

it("leaves unmigrated deployments alone and waits for notifications even when cleanup fails", async () => {
  const event = { cron: "0 * * * *" } as ScheduledController;
  await runScheduled(event, {} as Bindings);
  expect(runImportCleanup).not.toHaveBeenCalled();

  const finished = vi.fn();
  let release!: () => void;
  vi.mocked(dispatchSubscriptionNotifications).mockImplementationOnce(
    () => new Promise((resolve) => { release = () => resolve(finished()); }),
  );
  vi.mocked(runImportCleanup).mockRejectedValueOnce(new Error("cleanup failed"));
  const scheduled = runScheduled(event, { MCP_IMPORT_CLEANUP_ENABLED: "true" } as Bindings)
    .catch((error) => { expect(finished).toHaveBeenCalledOnce(); throw error; });
  const assertion = expect(scheduled).rejects.toThrow("cleanup failed");
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await assertion;
});
