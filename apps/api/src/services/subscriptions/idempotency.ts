import { and, eq } from "drizzle-orm";
import type { SubscriptionWriteInput } from "@subtrack/schemas/subscription-command";
import {
  subscriptionCreateKeyTable,
  trackedSubscriptionTable,
} from "../../db/schema";
import type { Db } from "../../request-context";
import {
  createSubscription,
  publicSubscriptionRow,
  type SubscriptionCreateContext,
} from "../views/subscriptions";

const sha256 = async (value: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");

export const isCreateKey = (value: string) =>
  /^[A-Za-z0-9._:-]{1,128}$/.test(value);

export async function createFingerprint(key: string, input: SubscriptionWriteInput) {
  // Zod outputs a flat object with canonical defaults; sort independently of
  // the client's JSON property order. Version the fingerprint for future schemas.
  const [keyHash, requestHash] = await Promise.all([
    sha256(key),
    sha256("v1:" + JSON.stringify(input, Object.keys(input).sort())),
  ]);
  return { keyHash, requestHash };
}

export async function createSubscriptionOnce(
  db: Db,
  userId: string,
  key: string,
  input: SubscriptionWriteInput,
  beforeCreate?: () => Promise<SubscriptionCreateContext>,
) {
  const { keyHash, requestHash } = await createFingerprint(key, input);

  const lookup = async () => {
    const keys = subscriptionCreateKeyTable;
    const subscriptions = trackedSubscriptionTable;
    const existing = await db
      .select()
      .from(keys)
      .leftJoin(
        subscriptions,
        and(
          eq(subscriptions.id, keys.subscriptionId),
          eq(subscriptions.userId, keys.userId),
          eq(subscriptions.createIdempotencyKey, keys.key),
        ),
      )
      .where(and(eq(keys.userId, userId), eq(keys.key, keyHash)))
      .get();
    if (!existing) return null;
    if (existing.subscription_create_key.requestHash !== requestHash)
      return { outcome: "conflict" } as const;
    if (!existing.tracked_subscription) return { outcome: "deleted" } as const;
    return {
      outcome: "created",
      subscription: publicSubscriptionRow(existing.tracked_subscription),
    } as const;
  };

  const existing = await lookup();
  if (existing) return existing;
  try {
    const subscription = await createSubscription(db, userId, input, {
      key: keyHash,
      hash: requestHash,
    }, await beforeCreate?.());
    return { outcome: "created", subscription } as const;
  } catch (error) {
    // The insert trigger arbitrates concurrent writers and rolls back the loser.
    // Read again after failure: the winner can also have consumed the last slot.
    const winner = await lookup();
    if (winner) return winner;
    throw error;
  }
}
