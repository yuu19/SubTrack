import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../../request-context";
import { createTestDb } from "../../services/test-db";

const origin = "https://subtracknotify.com";
const env = {} as Bindings;
let fixture: Awaited<ReturnType<typeof createTestDb>>;
let app: ReturnType<typeof import("../../app").createApp>;
let owner: string;
let other: string;

const subscription = {
  serviceName: "Native test subscription",
  amount: 1200,
  currency: "JPY",
  cycle: "monthly",
  firstScheduledBillingDate: "2027-01-15",
  billingDay: 15,
};

const request = (
  path: string,
  {
    method = "GET",
    cookie,
    body,
  }: {
    method?: string;
    cookie?: string;
    body?: unknown;
  } = {},
) => {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (method !== "GET") headers.set("origin", origin);
  if (body !== undefined) headers.set("content-type", "application/json");
  return app.fetch(
    new Request(origin + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
};

const signUp = async (suffix: string) => {
  const response = await request("/api/auth/sign-up/email", {
    method: "POST",
    body: {
      name: "Synthetic native API test",
      email: `native-${suffix}@example.test`,
      password: "Isolated-native-test-01234567",
    },
  });
  if (!response.ok)
    throw new Error(`Synthetic signup failed: ${response.status}`);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("Synthetic signup did not set a session cookie");
  return cookie;
};

beforeAll(async () => {
  vi.stubEnv("E2E_AUTH_DISABLE_STRIPE", "true");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "subtrack-isolated-native-test-0123456789");
  vi.stubEnv("GOOGLE_CLIENT_ID", "synthetic");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "synthetic");
  fixture = await createTestDb();
  const { createApp } = await import("../../app");
  app = createApp(() => fixture.db);
  owner = await signUp("owner");
  other = await signUp("other");
});

afterAll(() => {
  fixture?.sqlite.close();
  vi.unstubAllEnvs();
});

describe("native /api/v1 JSON routes", () => {
  it("requires authentication and returns private JSON errors", async () => {
    for (const path of ["/subscriptions", "/calendar", "/analysis"]) {
      const response = await request(`/api/v1${path}`);
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toMatchObject({
        error: { code: "unauthorized", message: expect.any(String) },
      });
    }
  });

  it("rejects invalid input and unexpected media types with normal HTTP statuses", async () => {
    const invalid = await request("/api/v1/subscriptions", {
      method: "POST",
      cookie: owner,
      body: { ...subscription, amount: "not-a-number" },
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: {
        code: "validation_failed",
        issues: expect.arrayContaining([
          { path: "amount", message: expect.any(String) },
        ]),
      },
    });

    const invalidId = await request("/api/v1/subscriptions/0", {
      cookie: owner,
    });
    expect(invalidId.status).toBe(400);

    for (const [contentType, body, status, code] of [
      ["text/plain", "plain", 415, "unsupported_media_type"],
      ["application/json", "{", 400, "invalid_json"],
      [
        "application/json",
        JSON.stringify({ oversized: "a".repeat(70 * 1024) }),
        413,
        "body_too_large",
      ],
    ] as const) {
      const response = await app.fetch(
        new Request(origin + "/api/v1/subscriptions", {
          method: "POST",
          headers: { origin, cookie: owner, "content-type": contentType },
          body,
        }),
        env,
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code } });
    }
  });

  it("returns a permission error at the free plan's active subscription limit", async () => {
    const account = await signUp("free-limit");
    for (let index = 0; index < 5; index++) {
      const response = await request("/api/v1/subscriptions", {
        method: "POST",
        cookie: account,
        body: { ...subscription, serviceName: `Free subscription ${index}` },
      });
      expect(response.status).toBe(201);
    }
    const denied = await request("/api/v1/subscriptions", {
      method: "POST",
      cookie: account,
      body: subscription,
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: "free_limit_reached", message: expect.any(String) },
    });
  });

  it("runs the owner CRUD lifecycle with DTOs and rejects access by another tenant", async () => {
    const created = await request("/api/v1/subscriptions", {
      method: "POST",
      cookie: owner,
      body: subscription,
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toContain("no-store");
    expect(created.headers.get("vary")).toContain("Cookie");
    const payload = (await created.json()) as {
      subscription: { id: number; createdAt: string };
    };
    const { id } = payload.subscription;
    const path = `/api/v1/subscriptions/${id}`;
    expect(created.headers.get("location")).toBe(path);
    expect(payload.subscription).toMatchObject({
      ...subscription,
      firstPaymentDate: null,
      status: "active",
    });
    expect(payload.subscription).not.toHaveProperty("userId");
    expect(payload.subscription).not.toHaveProperty("lastNotifiedAt");
    expect(payload.subscription).not.toHaveProperty("billingIntervalMonths");
    expect(new Date(payload.subscription.createdAt).toISOString()).toBe(
      payload.subscription.createdAt,
    );

    const otherList = await request("/api/v1/subscriptions", { cookie: other });
    expect(await otherList.json()).toEqual({ subscriptions: [] });
    for (const [method, suffix, body] of [
      ["GET", "", undefined],
      ["PATCH", "", { amount: 1 }],
      ["POST", "/cancel", undefined],
      ["POST", "/reactivate", undefined],
      ["DELETE", "", undefined],
    ] as const) {
      const denied = await request(path + suffix, {
        method,
        body,
        cookie: other,
      });
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({
        error: { code: "subscription_not_found" },
      });
    }
    const own = await request(path, { cookie: owner });
    expect(own.status).toBe(200);
    expect(await own.json()).toMatchObject({
      subscription: { id, amount: 1200, status: "active" },
    });

    const updated = await request(path, {
      method: "PATCH",
      cookie: owner,
      body: { amount: 1400, planName: "Native plan" },
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      subscription: {
        ...subscription,
        id,
        amount: 1400,
        planName: "Native plan",
      },
    });

    const calendar = await request("/api/v1/calendar", { cookie: owner });
    expect(await calendar.json()).toMatchObject({
      subscriptions: [
        {
          id,
          firstScheduledBillingDate: subscription.firstScheduledBillingDate,
        },
      ],
    });
    const otherCalendar = await request("/api/v1/calendar", { cookie: other });
    expect(await otherCalendar.json()).toMatchObject({ subscriptions: [] });
    const analysis = await request("/api/v1/analysis", { cookie: owner });
    expect(await analysis.json()).toMatchObject({
      analytics: {
        service: {
          monthly: { summaries: [{ currency: "JPY", total: 1400 }] },
        },
      },
    });
    const otherAnalysis = await request("/api/v1/analysis", { cookie: other });
    expect(await otherAnalysis.json()).toMatchObject({
      analytics: { service: { monthly: { summaries: [] } } },
    });

    const canceled = await request(path + "/cancel", {
      method: "POST",
      cookie: owner,
    });
    expect(canceled.status).toBe(200);
    expect(await canceled.json()).toMatchObject({
      subscription: { id, status: "canceled", canceledAt: expect.any(String) },
    });
    const reactivated = await request(path + "/reactivate", {
      method: "POST",
      cookie: owner,
    });
    expect(reactivated.status).toBe(200);
    expect(await reactivated.json()).toMatchObject({
      subscription: { id, status: "active", canceledAt: null },
    });

    const deleted = await request(path, { method: "DELETE", cookie: owner });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    const missing = await request(path, { cookie: owner });
    expect(missing.status).toBe(404);
    const list = await request("/api/v1/subscriptions", { cookie: owner });
    expect(await list.json()).toEqual({ subscriptions: [] });
  });
});
