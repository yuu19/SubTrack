import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { user, pushSubscriptionTable } from "../../../../db/schema";
import type { Bindings } from "../../../../request-context";
import { createTestDb } from "../../../../services/test-db";

const send = vi.hoisted(() =>
  vi.fn<
    (
      device: { endpoint: string },
      payload: { title: string; data: { url: string } },
      options: { ttlSeconds: number; signal: AbortSignal },
    ) => Promise<Response>
  >(),
);
vi.mock("../../../../services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../services/push")>()),
  sendWebPush: send,
}));

const origin = "https://subtracknotify.com";
const path = "/api/notifications/test";
const env = {} as Bindings;
let fixture: Awaited<ReturnType<typeof createTestDb>>;
let app: ReturnType<typeof import("../../../../app").createApp>;
let owner: { id: string; cookie: string };
let other: typeof owner;
const request = (
  route: string,
  body: unknown,
  cookie?: string,
  options: { contentType?: string; requestOrigin?: string } = {},
) =>
  app.fetch(
    new Request(origin + route, {
      method: "POST",
      headers: {
        origin: options.requestOrigin ?? origin,
        "content-type": options.contentType ?? "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
    env,
  );

async function signup(suffix: string): Promise<typeof owner> {
  const response = await request("/api/auth/sign-up/email", {
    name: "Synthetic UI test",
    email: `subtrack-notification-test-${suffix}@example.test`,
    password: "Isolated-notification-test-01234567",
  });
  if (!response.ok) throw new Error(`Test signup failed: ${response.status}`);
  const data = (await response.json()) as { user: { id: string } };
  return {
    id: data.user.id,
    cookie: response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; "),
  };
}

async function device(
  account: typeof owner,
  name: string,
  options: { endpoint?: string; expirationTime?: Date } = {},
) {
  const endpoint =
    options.endpoint ?? `https://fcm.googleapis.com/fcm/send/synthetic-${name}`;
  const [row] = await fixture.db
    .insert(pushSubscriptionTable)
    .values({
      userId: account.id,
      endpoint,
      p256dh: "mock-p256dh",
      auth: "mock-auth",
      expirationTime: options.expirationTime,
    })
    .returning({ id: pushSubscriptionTable.id });
  return { ...row, endpoint };
}
const sendBody = (deviceId: number, account = owner) => ({
  deviceId,
  expectedUserId: account.id,
});
const confirm = (testId: string, account = owner) =>
  request(path + "/confirm", { testId }, account.cookie);
const tapUrl = () => new URL(send.mock.calls[0]![1].data.url, origin);
const receipt = (url = tapUrl()) =>
  new URLSearchParams(url.hash.slice(1)).get("push-test")!;

beforeAll(async () => {
  vi.stubEnv("E2E_AUTH_DISABLE_STRIPE", "true");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-notification-test-0123456789");
  vi.stubEnv("GOOGLE_CLIENT_ID", "synthetic");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "synthetic");
  fixture = await createTestDb();
  // Exercise the actual D1 migration instead of assuming matching DDL.
  fixture.sqlite.exec("DROP TABLE push_notification_test");
  fixture.sqlite.exec(
    readFileSync(
      new URL(
        "../../../../../migrations/0032_push_notification_test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const { createApp } = await import("../../../../app");
  app = createApp(() => fixture.db);
  owner = await signup("owner");
  other = await signup("other");
});

beforeEach(() => {
  send.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubEnv("VAPID_PUBLIC_KEY", "synthetic");
  vi.stubEnv("VAPID_PRIVATE_KEY", "synthetic");
  fixture.sqlite.exec(
    "DELETE FROM push_notification_test; DELETE FROM push_subscription",
  );
});

afterAll(() => {
  fixture?.sqlite.close();
  vi.unstubAllEnvs();
});

it("authenticates, scopes by owner, validates request and rejects an outdated account switch", async () => {
  const row = await device(owner, "owned");
  expect((await request(path, sendBody(row.id))).status).toBe(401);
  expect(
    (await request(path + "/confirm", { testId: crypto.randomUUID() })).status,
  ).toBe(401);
  expect(
    (await request(path, sendBody(row.id, other), other.cookie)).status,
  ).toBe(404);
  expect((await request(path, sendBody(row.id), other.cookie)).status).toBe(
    409,
  );
  expect(
    (
      await request(
        path,
        { ...sendBody(row.id), endpoint: row.endpoint },
        owner.cookie,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await request(path, sendBody(row.id), owner.cookie, {
        contentType: "text/plain",
      })
    ).status,
  ).toBe(415);
  expect(
    (
      await request(
        path,
        { ...sendBody(row.id), padding: "x".repeat(2000) },
        owner.cookie,
      )
    ).status,
  ).toBe(413);
  expect(
    (
      await request(path, sendBody(row.id), owner.cookie, {
        requestOrigin: "https://other.example.test",
      })
    ).status,
  ).toBe(403);
  expect(send).not.toHaveBeenCalled();
});

it("uses an owned endpoint only, distinguishes acceptance from a private one-time acknowledgement, and leaves preferences unchanged", async () => {
  await fixture.db
    .update(user)
    .set({ locale: "en", notificationMethod: "email" })
    .where(eq(user.id, owner.id));
  const row = await device(owner, "a");
  await device(owner, "b");
  await device(other, "c");
  const response = await request(path, sendBody(row.id), owner.cookie);
  expect(response.status).toBe(202);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const url = tapUrl();
  expect(url.pathname).toBe("/en/me/settings");
  expect(url.search).toBe("");
  const token = receipt(url);
  expect(token).toMatch(/^[0-9a-f-]{36}$/);
  const body = await response.json();
  expect(body).toEqual({ state: "accepted", expiresAt: expect.any(String) });
  expect(JSON.stringify(body)).not.toContain(token);
  const rowBefore = fixture.sqlite
    .prepare("SELECT token_hash, confirmed_at FROM push_notification_test")
    .get() as { token_hash: string; confirmed_at: number | null };
  expect(rowBefore.token_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(rowBefore.token_hash).not.toBe(token);
  expect(rowBefore.confirmed_at).toBeNull();
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ endpoint: row.endpoint }),
    expect.objectContaining({ title: "SubTrack test notification" }),
    expect.objectContaining({ ttlSeconds: 600 }),
  );
  expect((await confirm(token, other)).status).toBe(404);
  expect((await confirm(token, owner)).status).toBe(200);
  const firstConfirm = fixture.sqlite
    .prepare("SELECT confirmed_at FROM push_notification_test")
    .pluck()
    .get();
  expect(firstConfirm).toEqual(expect.any(Number));
  expect(await (await confirm(token)).json()).toEqual({ state: "confirmed" });
  expect(
    fixture.sqlite
      .prepare("SELECT confirmed_at FROM push_notification_test")
      .pluck()
      .get(),
  ).toBe(firstConfirm);
  fixture.sqlite
    .prepare("UPDATE push_notification_test SET expires_at = ?")
    .run(Date.now() - 1);
  expect((await confirm(token)).status).toBe(404);
  expect(
    (await fixture.db.query.user.findFirst({ where: eq(user.id, owner.id) }))
      ?.notificationMethod,
  ).toBe("email");
});

it("admits only one parallel send per account across devices and limits repeated attempts", async () => {
  const a = await device(owner, "first");
  const b = await device(owner, "second");
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      request(path, sendBody(index % 2 ? a.id : b.id), owner.cookie),
    ),
  );
  expect(results.map((result) => result.status).sort()).toEqual([
    202, 429, 429, 429, 429, 429, 429, 429,
  ]);
  expect(
    results.find((result) => result.status === 429)?.headers.get("retry-after"),
  ).toMatch(/^([1-5]?\d|60)$/);
  expect(send).toHaveBeenCalledTimes(1);
  const now = Date.now();
  fixture.sqlite
    .prepare("UPDATE push_notification_test SET requested_at = ?")
    .run(now - 120_000);
  const insert = fixture.sqlite.prepare(
    "INSERT INTO push_notification_test (token_hash, user_id, requested_at, expires_at) VALUES (?, ?, ?, ?)",
  );
  for (let i = 0; i < 9; i += 1)
    insert.run(`synthetic-${i}`, owner.id, now - 3_600_000, now - 1);
  expect((await request(path, sendBody(b.id), owner.cookie)).status).toBe(429);
  expect(send).toHaveBeenCalledTimes(1);
});

it("distinguishes provider rejection, missing configuration and expired subscriptions without touching other devices", async () => {
  const owned = await device(owner, "gone");
  const intact = await device(other, "intact");
  const expired = await device(owner, "expired", {
    expirationTime: new Date(Date.now() - 1000),
  });
  const unsupported = await device(owner, "unsupported", {
    endpoint: "https://unsupported.example.test/non-deliverable",
  });
  expect(
    (await request(path, sendBody(unsupported.id), owner.cookie)).status,
  ).toBe(404);
  expect((await request(path, sendBody(expired.id), owner.cookie)).status).toBe(
    410,
  );
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  expect((await request(path, sendBody(owned.id), owner.cookie)).status).toBe(
    503,
  );
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv("VAPID_PRIVATE_KEY", "synthetic");
  send.mockResolvedValueOnce(new Response(null, { status: 410 }));
  expect((await request(path, sendBody(owned.id), owner.cookie)).status).toBe(
    410,
  );
  expect(
    await fixture.db.query.pushSubscriptionTable.findFirst({
      where: eq(pushSubscriptionTable.id, owned.id),
    }),
  ).toBeUndefined();
  expect(
    await fixture.db.query.pushSubscriptionTable.findFirst({
      where: eq(pushSubscriptionTable.id, expired.id),
    }),
  ).toBeUndefined();
  expect(
    await fixture.db.query.pushSubscriptionTable.findFirst({
      where: eq(pushSubscriptionTable.id, intact.id),
    }),
  ).toBeDefined();
  send.mockRejectedValueOnce(new Error("Synthetic provider failure"));
  expect(
    (await request(path, sendBody(intact.id, other), other.cookie)).status,
  ).toBe(502);
  expect(
    (await request(path, sendBody(intact.id, other), other.cookie)).status,
  ).toBe(429);
});
