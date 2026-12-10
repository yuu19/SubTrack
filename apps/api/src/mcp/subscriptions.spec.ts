import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  getNextBillingDate,
  toBillingSchedule,
} from "@subtrack/domain/billing-dates";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { user } from "../db/schema";
import { listSubscriptions } from "../services/views/subscriptions";
import { createPreviewFixture, previewUserId } from "./preview-fixture";
import { createSubscriptionMcp } from "./subscriptions";

const music = {
  serviceName: "Example Music",
  planName: "Personal",
  amount: 900,
  currency: "JPY",
  cycle: "monthly",
  billingDay: 25,
  nextBillingDate: "2026-12-25",
};

describe("subscription MCP preview", () => {
  let fixture: Awaited<ReturnType<typeof createPreviewFixture>>;
  let server: ReturnType<typeof createSubscriptionMcp>;
  let client: Client;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    fixture = await createPreviewFixture();
    server = createSubscriptionMcp(fixture.db, previewUserId);
    client = new Client({ name: "subtrack-test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://127.0.0.1:8789/mcp"), {
        fetch: (url, init) => server.fetch(new Request(url, init)),
      }),
    );
  });

  afterEach(async () => {
    vi.useRealTimers();
    await client?.close();
    await server?.close();
    fixture?.sqlite.close();
  });

  const preview = (...subscriptions: Record<string, unknown>[]) =>
    client.callTool({
      name: "preview_subscriptions",
      arguments: { subscriptions },
    });
  const create = (previewId: unknown, ...candidateIds: number[]) =>
    client.callTool({
      name: "create_subscriptions",
      arguments: { previewId, candidateIds },
    });
  const stored = () => listSubscriptions(fixture.db, previewUserId);

  it("previews duplicate, incomplete, and ready candidates before any write", async () => {
    const { tools } = await client.listTools();
    expect(
      tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint]),
    ).toEqual([
      ["preview_subscriptions", true],
      ["create_subscriptions", false],
    ]);

    const result = await preview(
      {
        ...music,
        serviceName: "Ｅｘａｍｐｌｅ　Ｖｉｄｅｏ",
        planName: "standard",
      },
      {
        ...music,
        serviceName: "Unknown Price",
        currency: null,
        nextBillingDate: null,
      },
      music,
      music,
    );
    expect(result.structuredContent).toMatchObject({
      previewId: expect.any(String),
      candidates: [
        { candidateId: 1, status: "possible_duplicate" },
        {
          candidateId: 2,
          status: "needs_confirmation",
          fieldsToReview: ["currency", "nextBillingDate"],
        },
        { candidateId: 3, status: "ready", billingDay: 25 },
        { candidateId: 4, status: "possible_duplicate" },
      ],
    });
    expect(await stored()).toHaveLength(1);

    const previewId = result.structuredContent?.previewId;
    expect(await create(previewId, 3, 1)).toMatchObject({
      isError: true,
      structuredContent: { error: "candidate_not_ready" },
    });
    expect(await stored()).toHaveLength(1);
    const first = await create(previewId, 3);
    expect(first.structuredContent).toMatchObject({
      results: [
        {
          candidateId: 3,
          status: "created",
          subscriptionId: expect.any(Number),
        },
      ],
    });
    const rows = await stored();
    expect(rows).toHaveLength(2);
    const subscription = rows.find(
      ({ serviceName }) => serviceName === music.serviceName,
    );
    if (!subscription) throw new Error("Expected a saved subscription");
    expect(subscription).toMatchObject({
      amount: music.amount,
      currency: music.currency,
      cycle: music.cycle,
      billingDay: 25,
      firstScheduledBillingDate: music.nextBillingDate,
      firstPaymentDate: null,
    });
    expect(await create(previewId, 3, 3)).toMatchObject({
      structuredContent: {
        results: [
          {
            candidateId: 3,
            status: "already_created",
            subscriptionId: subscription.id,
          },
        ],
      },
    });
    expect(await stored()).toHaveLength(2);
  });

  it.each([
    ["monthly", 25, 25, "2027-02-25"],
    ["monthly", 31, 31, "2027-02-28"],
    ["monthly", "last_day", null, "2027-02-28"],
    ["quarterly", 25, 25, "2027-03-25"],
    ["yearly", 25, 25, "2027-12-25"],
  ] as const)(
    "preserves %s billing day %s after the first charge",
    async (cycle, billingDay, storedDay, next) => {
      const result = await preview({ ...music, cycle, billingDay });
      expect(result.structuredContent).toMatchObject({
        candidates: [{ status: "ready", billingDay }],
      });
      expect(await create(result.structuredContent?.previewId, 1)).toMatchObject({
        structuredContent: { results: [{ status: "created" }] },
      });
      const row = (await stored()).find(
        ({ serviceName }) => serviceName === music.serviceName,
      );
      if (!row) throw new Error("Expected a saved subscription");
      expect(row.billingDay).toBe(storedDay);
      expect(getNextBillingDate(toBillingSchedule(row), "2027-02-01")).toBe(next);
    },
  );

  it("requires a billing day and compares charge dates in the user's time zone", async () => {
    await fixture.db
      .update(user)
      .set({ timeZone: "Asia/Tokyo" })
      .where(eq(user.id, previewUserId));
    vi.setSystemTime(new Date("2026-12-24T15:00:00Z"));

    const result = await preview(
      { ...music, billingDay: undefined },
      { ...music, nextBillingDate: "2026-12-24" },
      music,
    );
    expect(result.structuredContent).toMatchObject({
      candidates: [
        { status: "needs_confirmation", fieldsToReview: ["billingDay"] },
        { status: "needs_confirmation", fieldsToReview: ["nextBillingDate"] },
        { status: "ready" },
      ],
    });
  });

  it("blocks a pending candidate whose charge date passed after preview", async () => {
    await fixture.db
      .update(user)
      .set({ timeZone: "Asia/Tokyo" })
      .where(eq(user.id, previewUserId));
    vi.setSystemTime(new Date("2026-12-25T14:59:00Z"));
    const result = await preview(music);
    vi.setSystemTime(new Date("2026-12-25T15:00:00Z"));

    expect(await create(result.structuredContent?.previewId, 1)).toMatchObject({
      structuredContent: {
        results: [{ status: "blocked", reason: "past_billing_date" }],
      },
    });
    expect(await stored()).toHaveLength(1);
  });

  it("rechecks for duplicates when different previews are registered concurrently", async () => {
    const first = (await preview(music)).structuredContent?.previewId;
    const second = (await preview(music)).structuredContent?.previewId;
    const responses = await Promise.all([create(first, 1), create(second, 1)]);
    expect(responses.map(({ structuredContent }) => structuredContent)).toEqual(
      expect.arrayContaining([
        {
          results: [
            {
              candidateId: 1,
              status: "created",
              subscriptionId: expect.any(Number),
            },
          ],
        },
        { results: [{ candidateId: 1, status: "possible_duplicate" }] },
      ]),
    );
    expect(await stored()).toHaveLength(2);
  });

  it("rejects raw mail and expired previews", async () => {
    expect(
      await preview({ ...music, emailBody: "sample raw mail" }),
    ).toMatchObject({ isError: true });
    const result = await preview(music);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect(await create(result.structuredContent?.previewId, 1)).toMatchObject({
      isError: true,
      structuredContent: { error: "preview_expired" },
    });
    expect(await stored()).toHaveLength(1);
  });

  it("returns a result for each candidate when the account reaches its registration limit", async () => {
    const candidates = Array.from({ length: 5 }, (_, index) => ({
      ...music,
      serviceName: `Example Music ${index + 1}`,
    }));
    const result = await preview(...candidates);
    expect(
      await create(result.structuredContent?.previewId, 1, 2, 3, 4, 5),
    ).toMatchObject({
      structuredContent: {
        results: [
          { status: "created" },
          { status: "created" },
          { status: "created" },
          { status: "created" },
          { candidateId: 5, status: "blocked", reason: "freeLimitReached" },
        ],
      },
    });
    expect(await stored()).toHaveLength(5);
  });
});
