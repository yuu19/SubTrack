import type { Bindings, Db } from "../../request-context";
import {
  subscriptionWriteSchema,
  type SubscriptionWriteInput,
  type SubscriptionPatchInput,
} from "@subtrack/schemas/subscription-command";
import { billingIntervalForCycle } from "@subtrack/domain/billing-dates";
import { resolveTimeZone } from "@subtrack/domain/time-zone";
import { getFallbackSubscriptionColor } from "@subtrack/domain/subscription-colors";
import { findServiceTemplate } from "@subtrack/domain/service-templates";
import { and, desc, eq } from "drizzle-orm";
import { trackedSubscriptionTable } from "../../db/schema";
import { listActiveEntitlementsForUser } from "../entitlements";
import { imageDraftLimits } from "../image-draft-limits";
import { getCurrentPlan } from "../plan";
import { deleteSubscriptionIconImage } from "../subscription-icon-images";
import {
  getOwnedCategoryId,
  getOwnedPaymentMethodId,
  listSubscriptionManagementItems,
  resolveCurrentPlanForUser,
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

export function listSubscriptions(db: Db, userId: string) {
  return db
    .select()
    .from(trackedSubscriptionTable)
    .where(eq(trackedSubscriptionTable.userId, userId))
    .orderBy(desc(trackedSubscriptionTable.createdAt));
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
  return requireSubscription(
    await db.query.trackedSubscriptionTable.findFirst({
      where: ownedSubscription(userId, id),
    }),
  );
}

const normalizeOptionalText = (value: string | null) => value?.trim() || null;

async function resolveCreateSubscriptionColor(
  db: Db,
  userId: string,
  templateId: string | null,
) {
  const templateColor = templateId
    ? findServiceTemplate(templateId)?.color
    : null;
  if (templateColor) return templateColor;
  const records = await db.query.trackedSubscriptionTable.findMany({
    columns: { id: true },
    where: eq(trackedSubscriptionTable.userId, userId),
  });
  return getFallbackSubscriptionColor(records.length);
}

async function requireAvailableActiveSlot(
  db: Db,
  userId: string,
  excludeId?: number,
) {
  const plan = await resolveCurrentPlanForUser(db, userId);
  if (plan.isPremium) return;
  const active = await db.query.trackedSubscriptionTable.findMany({
    columns: { id: true },
    where: (subscription, { and, eq, ne }) =>
      and(
        eq(subscription.userId, userId),
        eq(subscription.status, "active"),
        excludeId === undefined ? undefined : ne(subscription.id, excludeId),
      ),
    limit: 5,
  });
  if (active.length >= 5)
    throw new SubscriptionCommandError("freeLimitReached");
}

async function resolveUserNotificationConfig(db: Db, userId?: string) {
  const user = userId
    ? await db.query.user.findFirst({
        where: (user, { eq }) => eq(user.id, userId),
        columns: { defaultNotifyDaysBefore: true, timeZone: true },
      })
    : undefined;
  return {
    defaultNotifyDaysBefore: user?.defaultNotifyDaysBefore ?? 3,
    timeZone: resolveTimeZone(user?.timeZone),
  };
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
  const hasPushSubscription = userId
    ? Boolean(
        await db.query.pushSubscriptionTable.findFirst({
          columns: { id: true },
          where: (pushSubscription, { eq }) =>
            eq(pushSubscription.userId, userId),
        }),
      )
    : false;

  return {
    imageDraftEnabled: Boolean(userId && imageDraftLimits(env)),
    billingTimeZone: notificationConfig.timeZone,
    defaultNotifyDaysBefore: notificationConfig.defaultNotifyDaysBefore,
    subscriptions,
    categories: managementItems.categories,
    paymentMethods: managementItems.paymentMethods,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? "",
    hasPushSubscription,
    currentPlan,
  };
}

async function subscriptionValues(
  db: Db,
  userId: string,
  input: SubscriptionWriteInput,
) {
  const { defaultNotifyDaysBefore } = await resolveUserNotificationConfig(
    db,
    userId,
  );
  return {
    categoryId: await getOwnedCategoryId(db, userId, input.categoryId),
    paymentMethodId: await getOwnedPaymentMethodId(
      db,
      userId,
      input.paymentMethodId,
    ),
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
    notifyDaysBefore: input.notifyDaysBefore ?? defaultNotifyDaysBefore,
    tags: [],
    cancellationUrl: normalizeOptionalText(input.cancellationUrl),
    cancellationMethod: input.cancellationMethod,
    cancellationMemo: normalizeOptionalText(input.cancellationMemo),
    cancellationDeadlineMemo: normalizeOptionalText(
      input.cancellationDeadlineMemo,
    ),
  };
}

export async function createSubscription(
  db: Db,
  userId: string,
  input: SubscriptionWriteInput,
) {
  if (input.iconType === "image")
    throw new SubscriptionCommandError("imageAfterCreate");
  await requireAvailableActiveSlot(db, userId);
  const values = await subscriptionValues(db, userId, input);
  const [created] = await db
    .insert(trackedSubscriptionTable)
    .values({
      ...values,
      userId,
      status: "active",
      color: await resolveCreateSubscriptionColor(
        db,
        userId,
        input.serviceTemplateId,
      ),
    })
    .returning();
  if (!created) throw new Error("Subscription insert returned no row");
  return created;
}

type SubscriptionRow = typeof trackedSubscriptionTable.$inferSelect;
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
  return row;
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
  return requireSubscription(row);
}

export async function reactivateSubscription(
  db: Db,
  userId: string,
  id: number,
) {
  await getSubscription(db, userId, id);
  await requireAvailableActiveSlot(db, userId, id);
  const [row] = await db
    .update(trackedSubscriptionTable)
    .set({
      status: "active",
      canceledAt: null,
      lastNotifiedAt: null,
      lastNotifiedDate: null,
      lastNotifiedBillingDate: null,
    })
    .where(ownedSubscription(userId, id))
    .returning();
  return requireSubscription(row);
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
