import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./handler";
import { POST as postEmailDraft } from "../email-draft/handler";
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

function setup(
  settings: Partial<Record<string, string>> = {},
  timeZone = "UTC",
) {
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
  const fetchMock = vi.fn(async (_input: string, _init: RequestInit) =>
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
  const invoke = (request: Request, handler: typeof POST) =>
    handler({
      request,
      locals: {
        db: { query: { user: { findFirst: async () => ({ timeZone }) } } },
      },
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
    } as unknown as Parameters<typeof POST>[0]);
  const call = (body = new Uint8Array([255, 216, 255])) =>
    invoke(
      new Request("https://example.org/api/subscriptions/image-draft", {
        method: "POST",
        headers: { "content-type": "image/jpeg" },
        body,
      }),
      POST,
    );
  const email = (body: string) =>
    invoke(
      new Request("https://example.org/api/subscriptions/email-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
      postEmailDraft,
    );
  return { call, db, fetchMock, contract, email };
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

it("sends distinct snippets as data and shares the image attempt limit", async () => {
  const { call, email, fetchMock, contract } = setup({
    AI_EMAIL_ENABLED: "true",
  });
  const excerpts = ["Plan A: JPY 900 per month", "Plan B: JPY 1800 per year"];
  const body = JSON.stringify({ excerpts: [...excerpts, excerpts[0]] });
  const response = await email(body);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ contracts: [contract] });
  const [, init] = fetchMock.mock.calls[0];
  expect(JSON.parse(String(init.body))).toMatchObject({
    input: JSON.stringify(excerpts),
    store: false,
    text: { format: { type: "json_schema", strict: true } },
  });
  await call();
  await call();
  await expect(email(body)).rejects.toMatchObject({ status: 429 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("rejects malformed or oversized excerpts and anonymous users before extraction", async () => {
  const { email, fetchMock } = setup({ AI_EMAIL_ENABLED: "true" });
  await expect(email("{")).rejects.toMatchObject({ status: 400 });
  await expect(
    email(JSON.stringify({ excerpts: [" "] })),
  ).rejects.toMatchObject({ status: 400 });
  await expect(email(" ".repeat(128 * 1024 + 1))).rejects.toMatchObject({
    status: 413,
  });
  session.mockResolvedValue(null);
  await expect(
    email(JSON.stringify({ excerpts: ["Plan A"] })),
  ).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("requires explicit email extraction enablement", async () => {
  const { email, fetchMock } = setup();
  await expect(
    email(JSON.stringify({ excerpts: ["Plan A"] })),
  ).rejects.toMatchObject({ status: 503 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  ["Asia/Tokyo", "2027-01-01"],
  ["America/Los_Angeles", "2026-12-31"],
])(
  "uses the billing date in %s as the reference date",
  async (timeZone, referenceDate) => {
    const { email, fetchMock } = setup({ AI_EMAIL_ENABLED: "true" }, timeZone);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
      await email(
        JSON.stringify({ excerpts: ["Recurring price changes on 2027-01-01"] }),
      );
      const [, init] = fetchMock.mock.calls[0];
      expect(JSON.parse(String(init.body))).toMatchObject({
        instructions: expect.stringContaining(
          `billing time zone: ${referenceDate}.`,
        ),
      });
    } finally {
      vi.useRealTimers();
    }
  },
);
