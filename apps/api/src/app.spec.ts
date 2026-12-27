import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parse } from "devalue";
import Stripe from "stripe";
import { createTestDb } from "./services/test-db";
import type { Bindings } from "./request-context";

const origin = "https://subtracknotify.com";
const storage = {} as Bindings;
let fixture: Awaited<ReturnType<typeof createTestDb>>;
let app: ReturnType<typeof import("./app").createApp>;

beforeAll(async () => {
  vi.stubEnv("E2E_AUTH_DISABLE_STRIPE", "true");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "subtrack-transport-test-0123456789abcdef");
  vi.stubEnv("SECRET_STRIPE_KEY", "sk_test_isolated_transport");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_isolated_transport");
  vi.stubEnv("GOOGLE_CLIENT_ID", "synthetic");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "synthetic");
  vi.stubEnv("SUBTRACK_LOCAL_API", "false");
  fixture = await createTestDb();
  const { createApp } = await import("./app");
  app = createApp(() => fixture.db);
});

afterAll(() => {
  fixture?.sqlite.close();
  vi.unstubAllEnvs();
});

const fetchApi = (path: string, init?: RequestInit) =>
  app.fetch(new Request(origin + path, init), storage);

describe("Hono worker boundary", () => {
  it("preserves Better Auth cookies and Date values across the existing origin", async () => {
    const signup = await fetchApi("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Synthetic",
        email: "transport@example.test",
        password: "Isolated-transport-123",
      }),
    });
    expect(signup.status).toBe(200);
    const cookie = signup.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .join("; ");
    expect(cookie).toContain("better-auth.session_token");
    const context = await fetchApi("/_subtrack/layout", {
      headers: { cookie, "x-subtrack-web-path": "/ja/subscriptions" },
    });
    expect(context.status).toBe(200);
    const wire = (await context.json()) as { kind: string; data: string };
    expect(wire.kind).toBe("data");
    expect(parse(wire.data).user).toEqual({
      id: expect.any(String),
      name: "Synthetic",
      email: "transport@example.test",
      role: "user",
      createdAt: expect.any(Date),
    });
    const signout = await fetchApi("/api/auth/sign-out", {
      method: "POST",
      headers: { origin, cookie },
    });
    expect(signout.status).toBe(200);
    expect(signout.headers.getSetCookie().length).toBeGreaterThan(0);
  });

  it.each(["/ja/calendar", "/en/analysis/", "/ja/me/settings"])(
    "requires a session on %s",
    async (path) => {
      const response = await fetchApi("/_subtrack/context", {
        headers: { "x-subtrack-web-path": path },
      });
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(origin + path.slice(0, 3));
    },
  );

  it("redirects protected pages and fails closed for admin when access is not configured", async () => {
    const context = await fetchApi("/_subtrack/context", {
      headers: { "x-subtrack-web-path": "/en/subscriptions" },
    });
    expect(context.status).toBe(303);
    expect(context.headers.get("location")).toBe(origin + "/en");
    const admin = await fetchApi("/_subtrack/admin-users", {
      headers: { "x-subtrack-web-path": "/ja" },
    });
    expect(admin.status).toBe(503);
  });

  it("preserves only a valid subscription notification target for a signed-out redirect", async () => {
    for (const [query, destination] of [
      ["123", "/en?notificationSubscription=123"],
      ["%2F%2Fexample.invalid", "/en"],
      ["9007199254740992", "/en"],
    ] as const) {
      const context = await fetchApi("/_subtrack/context", {
        headers: { "x-subtrack-web-path": `/en/subscriptions?subscription=${query}` },
      });
      expect(context.status).toBe(303);
      expect(context.headers.get("location")).toBe(origin + destination);
    }
  });

  it("does not accept cross-origin state changes and protects the private view shape", async () => {
    const native = await fetchApi("/api/v1/subscriptions");
    expect(native.status).toBe(401);
    const post = await fetchApi("/api/locale", {
      method: "POST",
      headers: {
        origin: "https://unrelated.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ locale: "en" }),
    });
    expect(post.status).toBe(403);
    const malformed = await fetchApi("/_subtrack/context", {
      headers: { "x-subtrack-web-path": "//unrelated.example/ja" },
    });
    expect(((await malformed.json()) as { status: number }).status).toBe(400);
  });

  it("has the same Stripe receiver path and rejects unsigned payloads", async () => {
    const response = await fetchApi("/api/stripe/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{ "id": "evt_fixture" }',
    });
    expect(response.status).toBe(400);
    const payload =
      '{ "id": "evt_fixture", "type": "customer.updated", "data": { "object": {} } }';
    const signature = new Stripe(
      "sk_test_isolated_transport",
    ).webhooks.generateTestHeaderString({
      payload,
      secret: "whsec_isolated_transport",
    });
    const signed = await fetchApi("/api/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": signature,
      },
      body: payload,
    });
    expect(signed.status).toBe(200);
    expect(await signed.json()).toEqual({ received: true });
  });
});
