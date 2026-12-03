import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  subscriptionPatchSchema,
  subscriptionWriteSchema,
} from "@subtrack/schemas/subscription-command";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "../../db/schema";
import { subscription, user, userEntitlement } from "../../db/schema";
import { getBillingNowMs } from "../billing-clock";
import { createTestDb } from "../test-db";
import {
  cancelSubscription,
  createSubscription,
  deleteSubscription,
  getSubscription,
  listSubscriptions,
  patchSubscription,
  reactivateSubscription,
  updateSubscription,
} from "../views/subscriptions";

let fixture: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  fixture = await createTestDb();
  await fixture.db.insert(user).values([
    {
      id: "owner",
      name: "Owner",
      email: "owner@example.test",
      defaultNotifyDaysBefore: 7,
    },
    { id: "other", name: "Other", email: "other@example.test" },
  ]);
});
afterEach(() => fixture.sqlite.close());

const fixtureInput = subscriptionWriteSchema.parse({
  serviceName: "Synthetic subscription",
  amount: 123.45,
  cycle: "monthly",
  currency: "USD",
  firstScheduledBillingDate: "2026-01-31",
  planName: "Example plan",
});

describe("framework-independent subscription services", () => {
  it("does not apply create defaults when patching just an amount", async () => {
    const db = fixture.db;
    const original = await createSubscription(db, "owner", fixtureInput);
    const patch = subscriptionPatchSchema.parse({ amount: 200 });
    expect(patch).toEqual({ amount: 200 });
    expect(subscriptionPatchSchema.safeParse({}).success).toBe(false);
    const latest = await patchSubscription(db, "owner", original.id, patch);
    expect(latest).toMatchObject({
      amount: 200,
      currency: "USD",
      planName: "Example plan",
      firstScheduledBillingDate: "2026-01-31",
      firstPaymentDate: null,
      notifyDaysBefore: 7,
    });
  });

  it("scopes all lookup and mutation operations to the authenticated actor", async () => {
    const db = fixture.db;
    const original = await createSubscription(db, "owner", fixtureInput);
    expect(await listSubscriptions(db, "other")).toEqual([]);
    for (const operation of [
      () => getSubscription(db, "other", original.id),
      () => patchSubscription(db, "other", original.id, { amount: 1 }),
      () => updateSubscription(db, "other", original.id, fixtureInput),
      () => cancelSubscription(db, "other", original.id),
      () => reactivateSubscription(db, "other", original.id),
      () => deleteSubscription(db, "other", original.id),
    ]) {
      await expect(operation()).rejects.toMatchObject({
        code: "subscriptionNotFound",
        status: 404,
      });
    }
    expect(await getSubscription(db, "owner", original.id)).toMatchObject({
      amount: fixtureInput.amount,
      status: "active",
    });
  });

  it("enforces the Free active limit across create and reactivate", async () => {
    const db = fixture.db;
    const active = [];
    for (let index = 0; index < 5; index++) {
      active.push(await createSubscription(db, "owner", fixtureInput));
    }
    await expect(
      createSubscription(db, "owner", fixtureInput),
    ).rejects.toMatchObject({
      code: "freeLimitReached",
      status: 403,
    });
    expect(
      (await cancelSubscription(db, "owner", active[0].id)).canceledAt,
    ).toBeInstanceOf(Date);
    await createSubscription(db, "owner", fixtureInput);
    await expect(
      reactivateSubscription(db, "owner", active[0].id),
    ).rejects.toMatchObject({
      code: "freeLimitReached",
      status: 403,
    });
  });
});

// Launch both callers before awaiting either and use independent connections to
// the same SQLite file. With count-then-mutate both callers would see 4 active.
async function withConcurrentSessions<T>(
  run: (a: typeof fixture.db, b: typeof fixture.db) => Promise<T>,
) {
  const directory = await mkdtemp(join(tmpdir(), "subtrack-quota-"));
  try {
    const path = join(directory, "quota.sqlite");
    await fixture.sqlite.backup(path);
    const first = new Database(path);
    const second = new Database(path);
    try {
      first.pragma("journal_mode = WAL");
      first.pragma("foreign_keys = ON");
      second.pragma("foreign_keys = ON");
      return await run(drizzle(first, { schema }), drizzle(second, { schema }));
    } finally {
      second.close();
      first.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("atomic subscription quotas", () => {
  async function addActive(count: number) {
    for (let index = 0; index < count; index++) {
      await createSubscription(fixture.db, "owner", fixtureInput);
    }
  }

  function expectOneActiveSlot(results: PromiseSettledResult<unknown>[]) {
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results).toContainEqual({
      status: "rejected",
      reason: expect.objectContaining({
        code: "freeLimitReached",
        status: 403,
      }),
    });
  }

  it("admits only one concurrent create into the last Free slot", async () => {
    await addActive(4);
    await withConcurrentSessions(async (a, b) => {
      expectOneActiveSlot(
        await Promise.allSettled([
          createSubscription(a, "owner", fixtureInput),
          createSubscription(b, "owner", fixtureInput),
        ]),
      );
      expect(
        (await listSubscriptions(a, "owner")).filter(
          (row) => row.status === "active",
        ),
      ).toHaveLength(5);
    });
  });

  it("admits only one concurrent reactivation into the last Free slot", async () => {
    const first = await createSubscription(fixture.db, "owner", fixtureInput);
    await cancelSubscription(fixture.db, "owner", first.id);
    const second = await createSubscription(fixture.db, "owner", fixtureInput);
    await cancelSubscription(fixture.db, "owner", second.id);
    await addActive(4);
    await withConcurrentSessions(async (a, b) => {
      expectOneActiveSlot(
        await Promise.allSettled([
          reactivateSubscription(a, "owner", first.id),
          reactivateSubscription(b, "owner", second.id),
        ]),
      );
      const rows = await listSubscriptions(a, "owner");
      expect(rows.filter((row) => row.status === "active")).toHaveLength(5);
      expect(rows.filter((row) => row.status === "canceled")).toHaveLength(1);
    });
  });

  it("makes concurrent create and reactivation share the Free quota", async () => {
    const previous = await createSubscription(
      fixture.db,
      "owner",
      fixtureInput,
    );
    await cancelSubscription(fixture.db, "owner", previous.id);
    await addActive(4);
    await withConcurrentSessions(async (a, b) => {
      expectOneActiveSlot(
        await Promise.allSettled([
          createSubscription(a, "owner", fixtureInput),
          reactivateSubscription(b, "owner", previous.id),
        ]),
      );
      expect(
        (await listSubscriptions(b, "owner")).filter(
          (row) => row.status === "active",
        ),
      ).toHaveLength(5);
    });
  });

  it("retains idempotent reactivation for an already active item at the Free limit", async () => {
    const first = await createSubscription(fixture.db, "owner", fixtureInput);
    await addActive(4);
    await expect(
      reactivateSubscription(fixture.db, "owner", first.id),
    ).resolves.toMatchObject({
      id: first.id,
      status: "active",
    });
  });

  it("allows Stripe Premium access until its access end, independently of the active count", async () => {
    const previous = await createSubscription(
      fixture.db,
      "owner",
      fixtureInput,
    );
    await cancelSubscription(fixture.db, "owner", previous.id);
    await addActive(5);
    const now = getBillingNowMs();
    await fixture.db.insert(subscription).values([
      {
        id: "expired",
        referenceId: "owner",
        plan: "premium",
        status: "active",
        periodEnd: new Date(now - 10_000),
      },
      {
        id: "canceling",
        referenceId: "owner",
        plan: "premium",
        status: "canceled",
        periodEnd: new Date(now + 86_400_000),
      },
    ]);
    await expect(
      createSubscription(fixture.db, "owner", fixtureInput),
    ).resolves.toMatchObject({ status: "active" });
    await expect(
      reactivateSubscription(fixture.db, "owner", previous.id),
    ).resolves.toMatchObject({ status: "active" });
    await expect(
      createSubscription(fixture.db, "other", fixtureInput),
    ).resolves.toMatchObject({ status: "active" });
  });

  it("does not count revoked entitlements, but honors an active lifetime entitlement", async () => {
    await addActive(5);
    await fixture.db.insert(userEntitlement).values({
      id: "revoked",
      userId: "owner",
      key: "premium_lifetime",
      source: "test",
      grantedAt: new Date(1),
      revokedAt: new Date(2),
    });
    await expect(
      createSubscription(fixture.db, "owner", fixtureInput),
    ).rejects.toMatchObject({ code: "freeLimitReached" });
    await fixture.db.insert(userEntitlement).values({
      id: "active",
      userId: "owner",
      key: "premium_lifetime",
      source: "test",
      grantedAt: new Date(3),
    });
    await expect(
      createSubscription(fixture.db, "owner", fixtureInput),
    ).resolves.toMatchObject({ status: "active" });
  });
});
