import { expect, it, vi } from "vitest";
import type { Bindings } from "./request-context";

const runScheduled = vi.hoisted(() => vi.fn(async () => {}));
const fetchApp = vi.hoisted(() => vi.fn(async () => new Response("fixture")));
vi.mock("./app", () => ({ createApp: () => ({ fetch: fetchApp }) }));
vi.mock("./jobs/dispatch", () => ({ runScheduled }));

it("leaves the API scheduler disabled until the explicit cutover", async () => {
  const { default: worker } = await import("./index");
  const event = { cron: "0 * * * *" } as ScheduledController;
  const waitUntil = vi.fn();
  const ctx = { waitUntil } as unknown as ExecutionContext;
  worker.scheduled(event, { CRON_ENABLED: "false" } as Bindings, ctx);
  expect(runScheduled).not.toHaveBeenCalled();
  const enabled = {
    CRON_ENABLED: "true",
    kv: { get: async () => null },
  } as unknown as Bindings;
  worker.scheduled(event, enabled, ctx);
  await waitUntil.mock.calls[0]?.[0];
  expect(runScheduled).toHaveBeenCalledExactlyOnceWith(event, enabled);
  expect(waitUntil).toHaveBeenCalledTimes(1);
});

it("runs the real Worker entry point without monitoring when no DSN is configured", async () => {
  const { default: worker } = await import("./index");
  const request = new Request("https://example.test/api/v1");
  const env = {} as Bindings;
  const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
  const response = await worker.fetch(request, env, ctx);
  expect(await response.text()).toBe("fixture");
  expect(fetchApp).toHaveBeenCalledWith(request, env, ctx);
});


it("pauses enabled Cron before the dispatch when KV says to pause or cannot be read", async () => {
  runScheduled.mockClear();
  const { default: worker } = await import("./index");
  const event = { cron: "0 * * * *" } as ScheduledController;
  for (const kv of [undefined, { get: async () => '{"mode":"off","pauseBackground":true}' }]) {
    const waitUntil = vi.fn();
    const ctx = { waitUntil } as unknown as ExecutionContext;
    worker.scheduled(event, { CRON_ENABLED: "true", kv } as unknown as Bindings, ctx);
    await waitUntil.mock.calls[0]?.[0];
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(runScheduled).not.toHaveBeenCalled();
  }
});
