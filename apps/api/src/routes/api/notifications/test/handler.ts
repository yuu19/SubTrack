import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_LOCALE } from "@subtrack/domain/constant";
import { isAppLocale, localizePathname } from "@subtrack/domain/locale-routing";
import { createAuth } from "../../../../auth/index";
import {
  pushSubscriptionTable,
  pushNotificationTest,
} from "../../../../db/schema";
import type { ApiEvent, ApiHandler } from "../../../../request-context";
import { sendWebPush } from "../../../../services/push";
import { isSupportedPushEndpoint } from "../../../../services/push-endpoint";

const minute = 60 * 1000;
const receiptLifetime = 10 * minute;
const day = 24 * 60 * minute;
const dailyLimit = 10;

const sendInput = z.strictObject({
  deviceId: z.number().int().positive(),
  expectedUserId: z.string().min(1).max(256),
});
const confirmInput = z.strictObject({ testId: z.uuidv4() });

const copy = {
  ja: {
    title: "SubTrackのテスト通知",
    body: "この通知をタップして受信を確認してください。",
  },
  en: {
    title: "SubTrack test notification",
    body: "Tap this notification to confirm you received it.",
  },
};

const json = (body: object, status: number, headers?: Record<string, string>) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store", ...headers },
  });

const getUser = async ({ request, url, locals: { db } }: ApiEvent) =>
  (
    await createAuth(db, { requestOrigin: url.origin }).api.getSession({
      headers: request.headers,
    })
  )?.user;

const hashToken = async (token: string) => {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

const isJson = (request: Request) =>
  request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ===
  "application/json";

export const POST: ApiHandler = async (event) => {
  const account = await getUser(event);
  if (!account?.id) return json({ code: "unauthorized" }, 401);
  const {
    request,
    locals: { db },
  } = event;
  if (!isJson(request)) return json({ code: "invalid_media_type" }, 415);
  const input = sendInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ code: "invalid_device" }, 400);
  if (input.data.expectedUserId !== account.id)
    return json({ code: "account_changed" }, 409);

  const device = await db.query.pushSubscriptionTable.findFirst({
    where: (row, { and, eq }) =>
      and(eq(row.id, input.data.deviceId), eq(row.userId, account.id)),
  });
  if (!device || !isSupportedPushEndpoint(device.endpoint))
    return json({ code: "device_not_found" }, 404);
  const sameDevice = and(
    eq(pushSubscriptionTable.id, device.id),
    eq(pushSubscriptionTable.userId, account.id),
    eq(pushSubscriptionTable.endpoint, device.endpoint),
    eq(pushSubscriptionTable.p256dh, device.p256dh),
    eq(pushSubscriptionTable.auth, device.auth),
  );
  const now = Date.now();
  if (device.expirationTime && device.expirationTime.getTime() <= now) {
    await db.delete(pushSubscriptionTable).where(sameDevice);
    return json({ code: "device_expired" }, 410);
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY)
    return json({ code: "push_unavailable" }, 503);

  const testId = crypto.randomUUID();
  const tokenHash = await hashToken(testId);
  const expiresAt = now + receiptLifetime;
  // SQLite serializes this predicate and insert in a single statement. Do not
  // split it into count + insert: parallel requests or tabs could both send.
  const claimed = await db.all<{ token_hash: string }>(sql`
    INSERT INTO push_notification_test (token_hash, user_id, requested_at, expires_at)
    SELECT ${tokenHash}, ${account.id}, ${now}, ${expiresAt}
    WHERE EXISTS (
      SELECT 1 FROM push_subscription WHERE ${sameDevice}
      AND (expiration_time IS NULL OR expiration_time > ${now})
    )
    AND NOT EXISTS (
      SELECT 1 FROM push_notification_test
      WHERE user_id = ${account.id} AND requested_at > ${now - minute}
    )
    AND (
      SELECT count(*) FROM push_notification_test
      WHERE user_id = ${account.id} AND requested_at > ${now - day}
    ) < ${dailyLimit}
    RETURNING token_hash
  `);
  if (!claimed.length) {
    const recent = await db.query.pushNotificationTest.findMany({
      columns: { requestedAt: true },
      where: (row, { and, eq, gt }) =>
        and(eq(row.userId, account.id), gt(row.requestedAt, now - day)),
      orderBy: (row, { desc }) => [desc(row.requestedAt)],
      limit: dailyLimit,
    });
    const retryAt = Math.max(
      (recent[0]?.requestedAt ?? 0) + minute,
      (recent.at(dailyLimit - 1)?.requestedAt ?? 0) + day,
    );
    if (retryAt <= now) return json({ code: "device_not_found" }, 404);
    return json({ code: "rate_limited" }, 429, {
      "retry-after": String(Math.ceil((retryAt - now) / 1000)),
    });
  }

  const locale = isAppLocale(account.locale) ? account.locale : DEFAULT_LOCALE;
  const payload = {
    ...copy[locale],
    icon: "/images/SubTrack_logo_192.png",
    tag: "subtrack-test",
    data: {
      url: `${localizePathname("/me/settings", locale)}#push-test=${testId}`,
    },
  };

  // Retain the rolling quota window, but not indefinite per-account history.
  await db
    .delete(pushNotificationTest)
    .where(
      and(
        eq(pushNotificationTest.userId, account.id),
        lt(pushNotificationTest.requestedAt, now - day),
      ),
    );

  let response: Response;
  try {
    response = await sendWebPush(device, payload, {
      ttlSeconds: Math.floor(receiptLifetime / 1000),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Do not log provider errors: they can include the private endpoint URL.
    return json({ code: "push_send_failed" }, 502);
  }

  if (response.status === 404 || response.status === 410) {
    await db.delete(pushSubscriptionTable).where(sameDevice);
    return json({ code: "device_expired" }, 410);
  }
  if (!response.ok) return json({ code: "push_send_failed" }, 502);
  return json(
    { state: "accepted", expiresAt: new Date(expiresAt).toISOString() },
    202,
  );
};

export const CONFIRM: ApiHandler = async (event) => {
  const account = await getUser(event);
  if (!account?.id) return json({ code: "unauthorized" }, 401);
  const {
    request,
    locals: { db },
  } = event;
  if (!isJson(request)) return json({ code: "invalid_media_type" }, 415);
  const input = confirmInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ code: "invalid_test" }, 400);
  const tokenHash = await hashToken(input.data.testId);
  const now = Date.now();
  const validReceipt = and(
    eq(pushNotificationTest.tokenHash, tokenHash),
    eq(pushNotificationTest.userId, account.id),
    gt(pushNotificationTest.expiresAt, now),
  );
  const confirmed = await db.all<{ confirmed_at: number }>(sql`
    UPDATE push_notification_test SET confirmed_at = ${now}
    WHERE ${and(validReceipt, isNull(pushNotificationTest.confirmedAt))}
    RETURNING confirmed_at
  `);
  if (confirmed.length) return json({ state: "confirmed" }, 200);

  // Network retries can recover a previously successful acknowledgement
  // without changing the timestamp or creating another receipt.
  const prior = await db.query.pushNotificationTest.findFirst({
    columns: { confirmedAt: true },
    where: validReceipt,
  });
  if (prior?.confirmedAt != null) return json({ state: "confirmed" }, 200);
  return json({ code: "test_not_found" }, 404);
};
