import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  subscriptionPatchSchema,
  subscriptionWriteSchema,
} from "@subtrack/schemas/subscription-command";
import { user } from "../../db/schema";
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
