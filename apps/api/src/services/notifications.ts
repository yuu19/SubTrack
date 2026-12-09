import type { Db } from "../request-context";
import dayjs from "dayjs";
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import {
  pushSubscriptionTable,
  trackedSubscriptionTable,
  subscription as subscriptionTable,
  user as userTable,
  verification as verificationTable,
} from "../db/schema";
import {
  getNextBillingDate,
  toBillingSchedule,
} from "@subtrack/domain/billing-dates";
import { sendWebPush } from "./push";
import { isSupportedPushEndpoint } from "./push-endpoint";
import { sendSubscriptionReminderEmail, sendTrialEndingEmail } from "./email";
import { createBillingPortalUrl } from "./stripe";
import { DEFAULT_LOCALE, DEFAULT_SUBSCRIPTION_CURRENCY, type AppLocale, type PushPreviewMode } from "@subtrack/domain/constant";
import {
  isAppLocale,
  localizePathname,
  PUBLIC_SITE_ORIGIN,
} from "@subtrack/domain/locale-routing";
import { subscriptionNotificationCopy } from "@subtrack/domain/i18n-copy";
import {
  addCalendarDays,
  diffCalendarDays,
  getLocalDateString,
  hasLocalTimeReached,
  normalizeDateString,
  resolveNotifyTime,
  resolveTimeZone,
} from "@subtrack/domain/time-zone";

export type NotificationDispatchResult = {
  evaluated: number;
  due: number;
  sent: number;
  failed: number;
  removed: number;
  updated: number;
};

const resolveUserLocale = (locale: string | null | undefined): AppLocale =>
  isAppLocale(locale) ? locale : DEFAULT_LOCALE;

const buildPayload = (
  subscription: typeof trackedSubscriptionTable.$inferSelect,
  locale: AppLocale,
  billingDate: string,
  notifyDays: number,
  previewMode: PushPreviewMode,
) => {
  const words = subscription.serviceName.trim().replace(/\s+/gu, " ");
  const characters = Array.from(words);
  const serviceName =
    characters.length > 42 ? `${characters.slice(0, 41).join("")}…` : words;
  // billingDate is already a calendar day in the account's time zone. Reuse
  // that day rather than converting midnight across another time zone.
  const date = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ja-JP", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${billingDate}T00:00:00Z`));
  const title = locale === "ja"
    ? notifyDays > 0
      ? `${serviceName}の支払いまであと${notifyDays}日`
      : notifyDays === 0
        ? `${serviceName}は今日が支払い日`
        : `${serviceName}の支払い日を確認`
    : notifyDays > 0
      ? `${serviceName}: payment in ${notifyDays} day${notifyDays === 1 ? "" : "s"}`
      : notifyDays === 0
        ? `${serviceName}: payment due today`
        : `${serviceName}: check your payment date`;
  const amount = previewMode === "detailed"
    ? new Intl.NumberFormat(locale === "en" ? "en-US" : "ja-JP", {
        style: "currency",
        currency: subscription.currency ?? DEFAULT_SUBSCRIPTION_CURRENCY,
      }).format(subscription.amount)
    : null;
  const body = locale === "ja"
    ? amount
      ? `${date}に${amount}の支払い予定です。アプリで契約内容を確認できます。`
      : `支払い予定日：${date}。アプリで契約内容を確認できます。`
    : amount
      ? `Scheduled payment: ${amount} on ${date}. Open SubTrack to review.`
      : `Scheduled payment: ${date}. Open SubTrack to review the subscription.`;

  return {
    title: previewMode === "private"
      ? locale === "ja" ? "SubTrackのお知らせ" : "SubTrack reminder"
      : title,
    body: previewMode === "private"
      ? locale === "ja" ? "アプリで予定を確認してください。" : "Open the app to review your reminders."
      : body,
    icon: "/images/SubTrack_logo_192.png",
    badge: "/images/SubTrack_notification_badge_96.png",
    tag: `subscription-${subscription.id}-${billingDate}`,
    data: {
      url: `${localizePathname("/subscriptions", locale)}?subscription=${encodeURIComponent(
        String(subscription.id),
      )}`,
      subscriptionId: subscription.id,
    },
  };
};

const formatBillingDate = (
  value: string | null | undefined,
  locale: AppLocale,
) => {
  if (!value) return subscriptionNotificationCopy[locale].notSet;
  const normalized = normalizeDateString(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : value;
};

const buildPublicUrl = (path: string) =>
  new URL(path, PUBLIC_SITE_ORIGIN).toString();

const resolveSubscriptionUrl = (
  locale: AppLocale,
  subscriptionId?: number | string,
) => {
  const subscriptionsPath = localizePathname("/subscriptions", locale);
  const pathWithDetail =
    subscriptionId === undefined
      ? subscriptionsPath
      : `${subscriptionsPath}?subscription=${encodeURIComponent(String(subscriptionId))}`;

  return buildPublicUrl(pathWithDetail);
};

export const dispatchSubscriptionNotifications = async (
  db: Db,
): Promise<NotificationDispatchResult> => {
  const now = new Date();
  const pushEnabled = Boolean(
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY,
  );
  const emailEnabled = Boolean(process.env.RESEND_API_KEY);

  if (!pushEnabled) {
    console.warn(
      "[subscription-notify] VAPID keys are not configured; push disabled.",
    );
  }
  if (!emailEnabled) {
    console.warn(
      "[subscription-notify] RESEND_API_KEY is not configured; email disabled.",
    );
  }
  const subscriptions = await db
    .select()
    .from(trackedSubscriptionTable)
    .where(eq(trackedSubscriptionTable.status, "active"));
  const updated = 0;
  const userIds = Array.from(
    new Set(subscriptions.map((sub) => sub.userId).filter(Boolean)),
  ) as string[];

  const users =
    userIds.length > 0
      ? await db.select().from(userTable).where(inArray(userTable.id, userIds))
      : [];

  const userById = new Map(users.map((user) => [user.id, user]));

  const dueSubscriptions: {
    subscription: typeof trackedSubscriptionTable.$inferSelect;
    targetDate: string;
    billingDate: string;
    notifyDays: number;
  }[] = [];

  for (const sub of subscriptions) {
    if (sub.status !== "active" || !sub.userId) continue;
    const user = userById.get(sub.userId);
    if (!user) continue;
    const userTimeZone = resolveTimeZone(user.timeZone);
    const userNotifyTime = resolveNotifyTime(user.defaultNotifyTime);
    const today = getLocalDateString(now, userTimeZone);
    const schedule = toBillingSchedule(sub);

    const notifyDays = Number(sub.notifyDaysBefore ?? 0);
    if (!Number.isInteger(notifyDays) || notifyDays < 0 || notifyDays > 365)
      continue;

    // Evaluate only the most recent scheduled local reminder. The window ends at
    // the next local reminder time (elapsed hours vary across DST), allowing
    // hourly cron and failed deliveries to cross midnight without replaying history.
    const targetDate = hasLocalTimeReached(now, userTimeZone, userNotifyTime)
      ? today
      : addCalendarDays(today, -1);
    const billingDate = addCalendarDays(targetDate, notifyDays);
    if (getNextBillingDate(schedule, billingDate) !== billingDate) {
      continue;
    }
    if (sub.lastNotifiedBillingDate === billingDate) continue;

    dueSubscriptions.push({
      subscription: sub,
      targetDate,
      billingDate,
      notifyDays: diffCalendarDays(billingDate, today),
    });
  }

  if (dueSubscriptions.length === 0) {
    return {
      evaluated: subscriptions.length,
      due: 0,
      sent: 0,
      failed: 0,
      removed: 0,
      updated,
    };
  }

  const pushSubscriptions = await db
    .select()
    .from(pushSubscriptionTable)
    .where(inArray(pushSubscriptionTable.userId, userIds));

  const pushByUser = new Map<
    string,
    (typeof pushSubscriptionTable.$inferSelect)[]
  >();
  for (const pushSub of pushSubscriptions) {
    const list = pushByUser.get(pushSub.userId) ?? [];
    list.push(pushSub);
    pushByUser.set(pushSub.userId, list);
  }

  let sent = 0;
  let failed = 0;
  let removed = 0;
  const discardedDeviceIds = new Set<number>();
  const discardDevice = async (device: typeof pushSubscriptionTable.$inferSelect) => {
    await db
      .delete(pushSubscriptionTable)
      .where(and(
        eq(pushSubscriptionTable.id, device.id),
        eq(pushSubscriptionTable.userId, device.userId),
        eq(pushSubscriptionTable.endpoint, device.endpoint),
        eq(pushSubscriptionTable.p256dh, device.p256dh),
        eq(pushSubscriptionTable.auth, device.auth),
      ));
    discardedDeviceIds.add(device.id);
    removed += 1;
  };

  for (const due of dueSubscriptions) {
    const sub = due.subscription;
    const userId = sub.userId ?? "";
    const user = userById.get(userId);
    if (!user) continue;
    const userLocale = resolveUserLocale(user.locale);

    const method = user.notificationMethod ?? "email";
    const shouldPush = method === "push" || method === "both";
    const shouldEmail = method === "email" || method === "both";
    let delivered = false;

    if (shouldPush && pushEnabled) {
      const userPushSubscriptions = pushByUser.get(userId) ?? [];
      if (userPushSubscriptions.length > 0) {
        const payload = buildPayload(
          sub,
          userLocale,
          due.billingDate,
          due.notifyDays,
          user.pushPreviewMode ?? "summary",
        );

        for (const pushSub of userPushSubscriptions) {
          if (discardedDeviceIds.has(pushSub.id)) continue;
          try {
            if (!isSupportedPushEndpoint(pushSub.endpoint) ||
                (pushSub.expirationTime && pushSub.expirationTime <= now)) {
              // Legacy clients could register arbitrary URLs. Never request them.
              await discardDevice(pushSub);
              continue;
            }
            const response = await sendWebPush(
              {
                endpoint: pushSub.endpoint,
                p256dh: pushSub.p256dh,
                auth: pushSub.auth,
                expirationTime: pushSub.expirationTime ?? null,
              },
              payload,
            );

            if (response.status === 404 || response.status === 410) {
              await discardDevice(pushSub);
              continue;
            }

            if (response.ok) {
              sent += 1;
              delivered = true;
            } else {
              failed += 1;
            }
          } catch {
            // Provider/network errors can contain the full capability URL.
            console.error("[subscription-notify] failed to send push notification");
            failed += 1;
          }
        }
      }
    }

    if (shouldEmail && user.email && emailEnabled) {
      const subscriptionUrl = resolveSubscriptionUrl(userLocale, sub.id);
      try {
        await sendSubscriptionReminderEmail({
          user: { email: user.email, name: user.name },
          serviceName: sub.serviceName,
          notifyDays: due.notifyDays,
          billingDate: formatBillingDate(due.billingDate, userLocale),
          manageUrl: subscriptionUrl,
          locale: userLocale,
        });
        sent += 1;
        delivered = true;
      } catch (error) {
        console.error("[subscription-notify] failed to send email", error);
        failed += 1;
      }
    }

    if (delivered) {
      await db
        .update(trackedSubscriptionTable)
        .set({
          lastNotifiedAt: now,
          lastNotifiedDate: due.targetDate,
          lastNotifiedBillingDate: due.billingDate,
        })
        .where(eq(trackedSubscriptionTable.id, sub.id));
    }
  }

  return {
    evaluated: subscriptions.length,
    due: dueSubscriptions.length,
    sent,
    failed,
    removed,
    updated,
  };
};

export type TrialEndingDispatchResult = {
  evaluated: number;
  due: number;
  sent: number;
  failed: number;
  skipped: number;
};

const resolveReturnUrl = (locale: AppLocale) => {
  const settingsPath = localizePathname("/me/settings", locale);

  return buildPublicUrl(settingsPath);
};

export const dispatchTrialEndingEmails = async (
  db: Db,
): Promise<TrialEndingDispatchResult> => {
  const targetDay = dayjs().add(3, "day");
  const targetStart = targetDay.startOf("day").toDate();
  const targetEnd = targetDay.endOf("day").toDate();
  const targetKey = targetDay.format("YYYY-MM-DD");

  const rows = await db
    .select()
    .from(subscriptionTable)
    .leftJoin(userTable, eq(subscriptionTable.referenceId, userTable.id))
    .where(
      and(
        eq(subscriptionTable.status, "trialing"),
        isNotNull(subscriptionTable.trialEnd),
        gte(subscriptionTable.trialEnd, targetStart),
        lte(subscriptionTable.trialEnd, targetEnd),
      ),
    );

  if (rows.length === 0) {
    return { evaluated: 0, due: 0, sent: 0, failed: 0, skipped: 0 };
  }

  const identifiers = rows.map(
    ({ subscription }) => `trial-ending:${subscription.id}:${targetKey}`,
  );

  const sentRows = await db
    .select()
    .from(verificationTable)
    .where(inArray(verificationTable.identifier, identifiers));

  const sentIdentifiers = new Set(sentRows.map((row) => row.identifier));
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    const sub = row.subscription;
    const user = row.user;
    const identifier = `trial-ending:${sub.id}:${targetKey}`;

    if (!user || !user.email) {
      skipped += 1;
      continue;
    }
    const returnUrl = resolveReturnUrl(resolveUserLocale(user.locale));

    if (sentIdentifiers.has(identifier)) {
      skipped += 1;
      continue;
    }

    const customerId = sub.stripeCustomerId ?? user.stripeCustomerId;
    if (!customerId) {
      console.error("[trial-ending] stripe customer id is missing", sub.id);
      failed += 1;
      continue;
    }

    const manageUrl = await createBillingPortalUrl({ customerId, returnUrl });
    if (!manageUrl) {
      failed += 1;
      continue;
    }

    try {
      await sendTrialEndingEmail({
        user: { email: user.email, name: user.name },
        endDate: dayjs(sub.trialEnd ?? targetStart).format("YYYY-MM-DD"),
        manageUrl,
        planName: sub.plan,
        locale: resolveUserLocale(user.locale),
      });

      await db.insert(verificationTable).values({
        id: crypto.randomUUID(),
        identifier,
        value: targetKey,
        expiresAt: targetEnd,
      });

      sent += 1;
    } catch (error) {
      console.error("[trial-ending] failed to send email", error);
      failed += 1;
    }
  }

  return {
    evaluated: rows.length,
    due: rows.length,
    sent,
    failed,
    skipped,
  };
};
