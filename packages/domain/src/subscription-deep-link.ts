import type { AppLocale } from "./constant";
import { localizePathname } from "./locale-routing";

// A login return target can represent only a subscription number, never an
// arbitrary URL. The detail is still opened from the signed-in user's own list.
export const notificationSubscriptionParam = "notificationSubscription";

export function parseSubscriptionLinkId(value: string | null | undefined) {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  return Number.isSafeInteger(Number(value)) ? value : null;
}

export function subscriptionDetailPath(
  locale: AppLocale,
  id?: string | null,
  base = "",
): string {
  const subscriptionId = parseSubscriptionLinkId(id);
  return (
    base +
    localizePathname("/subscriptions", locale) +
    (subscriptionId ? `?subscription=${subscriptionId}` : "")
  );
}
