import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./handler";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";

const session = vi.hoisted(() => vi.fn());
vi.mock("../../../../auth/index", () => ({
  createAuth: () => ({ api: { getSession: session } }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function setup(settings: Partial<Record<string, string>> = {}) {
  const db = new Database(":memory:");
  db.exec(
    "CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user VALUES ('owner')",
  );
  db.exec(readFileSync("migrations/0028_subscription_image_quota.sql", "utf8"));
  session.mockResolvedValue({ user: { id: "owner" } });
  const contract = {
    serviceName: "Custom",
    planName: null,
    recurringAmount: null,
    currentCharge: 0,
    currency: null,
    cycle: null,
    firstPayment: null,
    nextBilling: "2027-01-04",
    trialEnd: null,
    previousPayment: null,
    contractStart: null,
    receiptIssued: "2026-12-01",
  };
  const fetchMock = vi.fn(async () =>
    Response.json({
      status: "completed",
      output: [
        {
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ contracts: [contract] }),
            },
          ],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const call = (body = new Uint8Array([255, 216, 255])) =>
    POST({
      request: new Request(
        "https://example.org/api/subscriptions/image-draft",
        {
          method: "POST",
          headers: { "content-type": "image/jpeg" },
          body,
        },
      ),
      locals: {},
      platform: {
        env: {
          OPENAI_API_KEY: "test",
          AI_IMAGE_ENABLED: "true",
          AI_IMAGE_DAILY_LIMIT: "100",
          AI_IMAGE_MONTHLY_LIMIT: "1000",
          ...settings,
          DB: {
            prepare: (sql: string) => ({
              bind: (...values: string[]) => ({
                run: () => ({ meta: db.prepare(sql).run(...values) }),
              }),
            }),
          },
        },
      },
    } as unknown as Parameters<typeof POST>[0]);
  return { call, db, fetchMock, contract };
}

it("returns a draft without converting a receipt or next billing date into a first payment", async () => {
  const { call, contract } = setup();
  expect(await (await call()).json()).toEqual({ contracts: [contract] });
});

it("limits upstream attempts per UTC day and renews the allowance", async () => {
  const { call, db, fetchMock } = setup();
  for (let i = 0; i < 3; i++) await call();
  await expect(call()).rejects.toMatchObject({ status: 429 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  db.exec("UPDATE subscription_image_daily_usage SET day = '2000-01-01'");
  expect((await call()).status).toBe(200);
});

it("rejects invalid images and anonymous requests before contacting OpenAI", async () => {
  const { call, fetchMock } = setup();
  await expect(call(new Uint8Array([1]))).rejects.toMatchObject({
    status: 415,
  });
  session.mockResolvedValue(null);
  await expect(call()).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("admits only one concurrent request when the shared daily allowance is one", async () => {
  const { call, fetchMock } = setup({ AI_IMAGE_DAILY_LIMIT: "1" });
  const results = await Promise.allSettled([call(), call(), call()]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  session.mockResolvedValue({ user: { id: "second" } });
  await expect(call()).rejects.toMatchObject({ status: 429 });
});

it("counts earlier days towards the monthly allowance and renews it next month", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-01T23:59:59Z"));
    const { call, fetchMock } = setup({ AI_IMAGE_MONTHLY_LIMIT: "1" });
    await call();
    vi.setSystemTime(new Date("2026-12-02T00:00:00Z"));
    session.mockResolvedValue({ user: { id: "another" } });
    await expect(call()).rejects.toMatchObject({ status: 429 });
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    expect((await call()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
it.each([
  { AI_IMAGE_ENABLED: "false" },
  { AI_IMAGE_DAILY_LIMIT: "0" },
  { AI_IMAGE_MONTHLY_LIMIT: "bad" },
])("fails closed for %o", async (settings) => {
  const { call, fetchMock } = setup(settings);
  await expect(call()).rejects.toMatchObject({ status: 503 });
  expect(fetchMock).not.toHaveBeenCalled();
});
