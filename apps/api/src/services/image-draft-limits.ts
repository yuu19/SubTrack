import { maxContractDraftsPerAccountPerDay } from "@subtrack/schemas/subscription-image-draft";
import type { Bindings } from "../request-context";
type Settings = Pick<
  Bindings,
  | "OPENAI_API_KEY"
  | "AI_IMAGE_ENABLED"
  | "AI_EMAIL_ENABLED"
  | "AI_IMAGE_DAILY_LIMIT"
  | "AI_IMAGE_MONTHLY_LIMIT"
>;

export function imageDraftLimits(env?: Settings) {
  return env?.AI_IMAGE_ENABLED === "true" ? contractDraftLimits(env) : null;
}

export function emailDraftLimits(env?: Settings) {
  return env?.AI_EMAIL_ENABLED === "true" ? contractDraftLimits(env) : null;
}

function contractDraftLimits(env: Settings) {
  if (!env.OPENAI_API_KEY) return null;
  const daily = Number(env.AI_IMAGE_DAILY_LIMIT);
  const monthly = Number(env.AI_IMAGE_MONTHLY_LIMIT);
  if (
    !Number.isSafeInteger(daily) ||
    daily < 1 ||
    !Number.isSafeInteger(monthly) ||
    monthly < 1
  )
    return null;
  return { daily, monthly };
}

// SQLite serializes writes. All three limits are checked by the same statement that reserves a call.
export async function reserveImageDraft(
  db: D1Database,
  userId: string,
  limits: { daily: number; monthly: number },
) {
  const day = new Date().toISOString().slice(0, 10);
  const monthStart = day.slice(0, 7) + "-01";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(monthStart + ":" + userId),
  );
  const key = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  await db
    .prepare("DELETE FROM subscription_image_daily_usage WHERE day < ?")
    .bind(monthStart)
    .run();
  const result = await db
    .prepare(
      `INSERT INTO subscription_image_daily_usage(day, account_key, attempts)
		SELECT ?, ?, 1 WHERE
			(SELECT COALESCE(SUM(attempts), 0) FROM subscription_image_daily_usage WHERE day = ?) < ?
			AND (SELECT COALESCE(SUM(attempts), 0) FROM subscription_image_daily_usage WHERE day BETWEEN ? AND ?) < ?
		ON CONFLICT(day, account_key) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?`,
    )
    .bind(
      day,
      key,
      day,
      limits.daily,
      monthStart,
      day,
      limits.monthly,
      maxContractDraftsPerAccountPerDay,
    )
    .run();
  return result.meta.changes === 1;
}
