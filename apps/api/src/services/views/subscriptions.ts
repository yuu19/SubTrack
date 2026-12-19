import type { Bindings, Db } from "../../request-context";
import {
  subscriptionWriteSchema,
  type SubscriptionWriteInput,
  type SubscriptionPatchInput,
} from "@subtrack/schemas/subscription-command";
import { billingIntervalForCycle } from "@subtrack/domain/billing-dates";
import { resolveUserNotificationConfig } from "../user-notification-config";
import { getFallbackSubscriptionColor } from "@subtrack/domain/subscription-colors";
import { findServiceTemplate } from "@subtrack/domain/service-templates";
import { and, desc, eq, getTableColumns, sql, SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
  subscription,
  trackedSubscriptionTable,
  userEntitlement,
} from "../../db/schema";
import {
  listActiveEntitlementsForUser,
  PREMIUM_LIFETIME_ENTITLEMENT_KEY,
} from "../entitlements";
import { getBillingNowMs } from "../billing-clock";
import { emailDraftLimits, imageDraftLimits } from "../image-draft-limits";
import { getCurrentPlan } from "../plan";
import { deleteSubscriptionIconImage } from "../subscription-icon-images";
import {
  getOwnedCategoryId,
  getOwnedPaymentMethodId,
  listSubscriptionManagementItems,
} from "../subscription-management-items";

const domainErrors = {
  freeLimitReached: 403,
  imageAfterCreate: 400,
  imageFromUploadOnly: 400,
  invalidSubscriptionInput: 400,
  subscriptionNotFound: 404,
} as const;

export class SubscriptionCommandError extends Error {
  readonly status: (typeof domainErrors)[keyof typeof domainErrors];

  constructor(readonly code: keyof typeof domainErrors) {
    super(code);
    this.name = "SubscriptionCommandError";
    this.status = domainErrors[code];
  }
}

// These storage-only fields must not appear in Web loaders or command results.
export function publicSubscriptionRow(
  row: typeof trackedSubscriptionTable.$inferSelect,
) {
  const {
    createIdempotencyKey: _key,
    createIdempotencyHash: _hash,
    ...publicRow
  } = row;
  return publicRow;
}

export async function listSubscriptions(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(trackedSubscriptionTable)
    .where(eq(trackedSubscriptionTable.userId, userId))
    .orderBy(desc(trackedSubscriptionTable.createdAt));
  return rows.map(publicSubscriptionRow);
}

const ownedSubscription = (userId: string, id: number) =>
  and(
    eq(trackedSubscriptionTable.id, id),
    eq(trackedSubscriptionTable.userId, userId),
  );

function requireSubscription<T>(row: T | null | undefined): T {
  if (!row) throw new SubscriptionCommandError("subscriptionNotFound");
  return row;
}

export async function getSubscription(db: Db, userId: string, id: number) {
  return publicSubscriptionRow(
    requireSubscription(
      await db.query.trackedSubscriptionTable.findFirst({
        where: ownedSubscription(userId, id),
      }),
    ),
  );
}

const normalizeOptionalText = (value: string | null) => value?.trim() || null;

async function resolveCreateSubscriptionColor(
  db: Db,
  userId: string,
  templateId: string | null,
  knownCount?: number,
) {
  const templateColor = templateId
    ? findServiceTemplate(templateId)?.color
    : null;
  if (templateColor) return templateColor;
  if (knownCount !== undefined) return getFallbackSubscriptionColor(knownCount);
  const records = await db.query.trackedSubscriptionTable.findMany({
    columns: { id: true },
    where: eq(trackedSubscriptionTable.userId, userId),
  });
  return getFallbackSubscriptionColor(records.length);
}

const FREE_ACTIVE_SUBSCRIPTION_LIMIT = 5;
const activeSubscription = alias(
  trackedSubscriptionTable,
  "active_subscription",
);

function hasAvailableActiveSlot(userId: string, excludeId?: number) {
  // Mirror getCurrentPlan: prefer the latest access end, then check its status.
  // Better Auth's timestamps (and the billing clock) use milliseconds.
  const now = getBillingNowMs();
  const accessEnd = sql`coalesce(${subscription.periodEnd}, ${subscription.trialEnd})`;
  const eligiblePlan = sql`coalesce((
    select (${accessEnd} > ${now}
      and ${subscription.status} in ('active', 'trialing', 'canceled'))
      or (${accessEnd} is null and ${subscription.status} in ('active', 'trialing'))
    from ${subscription}
    where ${subscription.referenceId} = ${userId}
    order by coalesce(${accessEnd}, 0) desc, ${subscription}.rowid
    limit 1
  ), 0)`;

  // Evaluate both entitlements and the active count in the same SQLite statement
  // that changes the row, so neither a second writer nor a plan change can race
  // a successful check.
  return sql`(${eligiblePlan}
    or exists (
      select 1 from ${userEntitlement}
      where ${userEntitlement.userId} = ${userId}
        and ${userEntitlement.key} = ${PREMIUM_LIFETIME_ENTITLEMENT_KEY}
        and ${userEntitlement.revokedAt} is null
    )
    or not exists (
      select 1 from ${trackedSubscriptionTable} as ${sql.identifier("active_subscription")}
      where ${activeSubscription.userId} = ${userId}
        and ${activeSubscription.status} = 'active'
        ${excludeId === undefined ? sql.empty() : sql`and ${activeSubscription.id} <> ${excludeId}`}
      limit 1 offset ${FREE_ACTIVE_SUBSCRIPTION_LIMIT - 1}
    ))`;
}

function selectSubscriptionInsert(
  values: typeof trackedSubscriptionTable.$inferInsert,
  userId: string,
  guard?: SQL,
) {
  // INSERT ... SELECT does not apply Drizzle's .values() defaults/encoding.
  // Use the table's insert column order and bind values using their encoders.
  const fields = Object.entries(getTableColumns(trackedSubscriptionTable))
    .filter(([, column]) => !column.generated)
    .map(([name, column]) => {
      const provided = values[name as keyof typeof values];
      const value =
        provided === undefined ? (column.default ?? null) : provided;
      return value instanceof SQL ? value : sql.param(value, column);
    });
  return sql`select ${sql.join(fields, sql`, `)} where ${hasAvailableActiveSlot(userId)} ${guard ? sql`and (${guard})` : sql.empty()}`;
}

export async function getSubscriptionPageData(
  db: Db,
  userId: string | undefined,
  env?: Bindings,
) {
  const notificationConfig = await resolveUserNotificationConfig(db, userId);
  const billingSubscriptions = userId
    ? await db.query.subscription.findMany({
        where: (subscription, { eq }) => eq(subscription.referenceId, userId),
      })
    : [];
  const entitlements = userId
    ? await listActiveEntitlementsForUser(db, userId)
    : [];
  const { currentPlan } = getCurrentPlan(billingSubscriptions, entitlements);
  const subscriptions = userId ? await listSubscriptions(db, userId) : [];
  const managementItems = userId
    ? await listSubscriptionManagementItems(db, userId)
    : {
        categories: [],
        paymentMethods: [],
      };

  return {
    imageDraftEnabled: Boolean(userId && imageDraftLimits(env)),
    emailDraftEnabled: Boolean(userId && emailDraftLimits(env)),
    billingTimeZone: notificationConfig.timeZone,
    defaultNotifyDaysBefore: notificationConfig.defaultNotifyDaysBefore,
    subscriptions,
    categories: managementItems.categories,
    paymentMethods: managementItems.paymentMethods,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? "",
    currentPlan,
  };
}

async function subscriptionValues(
  db: Db,
  userId: string,
  input: SubscriptionWriteInput,
) {
  return subscriptionColumns({
    ...input,
    categoryId: await getOwnedCategoryId(db, userId, input.categoryId),
    paymentMethodId: await getOwnedPaymentMethodId(
      db,
      userId,
      input.paymentMethodId,
    ),
    notifyDaysBefore:
      input.notifyDaysBefore ??
      (await resolveUserNotificationConfig(db, userId)).defaultNotifyDaysBefore,
  });
}

// Callers resolve references against the owner before mapping the validated input.
export function subscriptionColumns(
  input: SubscriptionWriteInput & { notifyDaysBefore: number },
) {
  return {
    categoryId: input.categoryId,
    paymentMethodId: input.paymentMethodId,
    serviceName: input.serviceName,
    serviceTemplateId: normalizeOptionalText(input.serviceTemplateId),
    planName: normalizeOptionalText(input.planName),
    serviceUrl: normalizeOptionalText(input.serviceUrl),
    priceEditedByUser: input.priceEditedByUser,
    iconType: input.iconType,
    iconValue: input.iconValue,
    billingIntervalMonths: billingIntervalForCycle(input.cycle),
    amount: input.amount,
    currency: input.currency,
    firstPaymentDate: input.firstPaymentDate,
    firstScheduledBillingDate: input.firstScheduledBillingDate,
    billingDay: input.billingDay,
    notifyDaysBefore: input.notifyDaysBefore,
    tags: [],
    cancellationUrl: normalizeOptionalText(input.cancellationUrl),
    cancellationMethod: input.cancellationMethod,
    cancellationMemo: normalizeOptionalText(input.cancellationMemo),
    cancellationDeadlineMemo: normalizeOptionalText(
      input.cancellationDeadlineMemo,
    ),
  };
}

// A batch may reuse its notification settings and the size of the identity
// snapshot. The insert must verify that snapshot before using the cached count.
export type SubscriptionCreateContext = {
  guard: SQL;
  subscriptionCount: number;
  defaultNotifyDaysBefore: number;
};

export async function createSubscription(
  db: Db,
  userId: string,
  input: SubscriptionWriteInput,
  idempotency?: { key: string; hash: string },
  context?: SubscriptionCreateContext,
) {
  if (input.iconType === "image")
    throw new SubscriptionCommandError("imageAfterCreate");
  const values = await subscriptionValues(db, userId, {
    ...input,
    notifyDaysBefore: input.notifyDaysBefore ?? context?.defaultNotifyDaysBefore,
  });
  const color = await resolveCreateSubscriptionColor(
    db,
    userId,
    input.serviceTemplateId,
    context?.subscriptionCount,
  );
  return insertActiveSubscription(
    db,
    userId,
    values,
    color,
    idempotency,
    context?.guard,
  );
}

export async function insertActiveSubscription(
  db: Db,
  userId: string,
  values: ReturnType<typeof subscriptionColumns>,
  color: string,
  idempotency?: { key: string; hash: string },
  guard?: SQL,
) {
  const [created] = await db
    .insert(trackedSubscriptionTable)
    .select(
      selectSubscriptionInsert(
        {
          ...values,
          userId,
          status: "active",
          color,
          createIdempotencyKey: idempotency?.key,
          createIdempotencyHash: idempotency?.hash,
        },
        userId,
        guard,
      ),
    )
    .returning();
  if (!created) throw new SubscriptionCommandError("freeLimitReached");
  return publicSubscriptionRow(created);
}

type SubscriptionRow = Awaited<ReturnType<typeof getSubscription>>;
type SubscriptionValues = Awaited<ReturnType<typeof subscriptionValues>>;

async function writeSubscriptionUpdate(
  db: Db,
  userId: string,
  existing: SubscriptionRow,
  input: SubscriptionWriteInput,
  values: Partial<SubscriptionValues>,
  bucket?: R2Bucket,
) {
  if (
    input.iconType === "image" &&
    (existing.iconType !== "image" || existing.iconValue !== input.iconValue)
  ) {
    throw new SubscriptionCommandError("imageFromUploadOnly");
  }
  const touchesIcon =
    values.iconType !== undefined || values.iconValue !== undefined;
  // Validate icon type/value together. If another request changes either, return a
  // fresh result on the next attempt instead of restoring an old uploaded image.
  const where = touchesIcon
    ? and(
        ownedSubscription(userId, existing.id),
        eq(trackedSubscriptionTable.iconType, existing.iconType),
        eq(trackedSubscriptionTable.iconValue, existing.iconValue),
      )
    : ownedSubscription(userId, existing.id);
  const [updated] = await db
    .update(trackedSubscriptionTable)
    .set(values)
    .where(where)
    .returning();
  if (!updated && touchesIcon) {
    await getSubscription(db, userId, existing.id);
    throw new SubscriptionCommandError("invalidSubscriptionInput");
  }
  const row = requireSubscription(updated);
  if (
    touchesIcon &&
    existing.iconType === "image" &&
    (row.iconType !== "image" || existing.iconValue !== row.iconValue)
  ) {
    await deleteSubscriptionIconImage(bucket, existing.iconValue);
  }
  return publicSubscriptionRow(row);
}

export async function updateSubscription(
  db: Db,
  userId: string,
  id: number,
  input: SubscriptionWriteInput,
  bucket?: R2Bucket,
) {
  const existing = await getSubscription(db, userId, id);
  return writeSubscriptionUpdate(
    db,
    userId,
    existing,
    input,
    await subscriptionValues(db, userId, input),
    bucket,
  );
}

export async function patchSubscription(
  db: Db,
  userId: string,
  id: number,
  patch: SubscriptionPatchInput,
  bucket?: R2Bucket,
) {
  const existing = await getSubscription(db, userId, id);
  const parsed = subscriptionWriteSchema.safeParse({ ...existing, ...patch });
  if (!parsed.success)
    throw new SubscriptionCommandError("invalidSubscriptionInput");

  const values = await subscriptionValues(db, userId, parsed.data);
  const delta: Partial<SubscriptionValues> = {};
  // Write only properties the caller chose, so concurrent changes to other
  // fields are not overwritten. The selected icon fields act as a pair.
  for (const key of Object.keys(patch) as (keyof SubscriptionPatchInput)[]) {
    if (patch[key] === undefined) continue;
    if (key === "cycle")
      delta.billingIntervalMonths = values.billingIntervalMonths;
    else {
      const column = key as Exclude<keyof SubscriptionPatchInput, "cycle">;
      Object.assign(delta, { [column]: values[column] });
    }
  }
  if (delta.iconType !== undefined || delta.iconValue !== undefined) {
    delta.iconType = values.iconType;
    delta.iconValue = values.iconValue;
  }
  return writeSubscriptionUpdate(
    db,
    userId,
    existing,
    parsed.data,
    delta,
    bucket,
  );
}

export async function cancelSubscription(db: Db, userId: string, id: number) {
  const [row] = await db
    .update(trackedSubscriptionTable)
    .set({ status: "canceled", canceledAt: new Date() })
    .where(ownedSubscription(userId, id))
    .returning();
  return publicSubscriptionRow(requireSubscription(row));
}

export async function reactivateSubscription(
  db: Db,
  userId: string,
  id: number,
) {
  const [row] = await db
    .update(trackedSubscriptionTable)
    .set({
      status: "active",
      canceledAt: null,
      lastNotifiedAt: null,
      lastNotifiedDate: null,
      lastNotifiedBillingDate: null,
    })
    .where(
      and(ownedSubscription(userId, id), hasAvailableActiveSlot(userId, id)),
    )
    .returning();
  if (row) return publicSubscriptionRow(row);
  await getSubscription(db, userId, id);
  throw new SubscriptionCommandError("freeLimitReached");
}

export async function deleteSubscription(
  db: Db,
  userId: string,
  id: number,
  bucket?: R2Bucket,
) {
  const [deleted] = await db
    .delete(trackedSubscriptionTable)
    .where(ownedSubscription(userId, id))
    .returning();
  const subscription = requireSubscription(deleted);
  if (subscription.iconType === "image") {
    await deleteSubscriptionIconImage(bucket, subscription.iconValue);
  }
}
