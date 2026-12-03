import type { ApiHandler } from "../../../../request-context";
import { httpError } from "../../../../http";
import { createAuth } from "../../../../auth/index";
import { DEFAULT_LOCALE, type AppLocale } from "@subtrack/domain/constant";
import { isAppLocale } from "@subtrack/domain/locale-routing";
import {
  listActiveEntitlementsForUser,
  PREMIUM_LIFETIME_ENTITLEMENT_KEY,
} from "../../../../services/entitlements";
import {
  createOneTimeCheckoutUrl,
  PREMIUM_LIFETIME_LOOKUP_KEY,
} from "../../../../services/stripe";
import {
  PREMIUM_LIFETIME_PRICE_CURRENCY,
  PREMIUM_LIFETIME_USD_PRICE_CURRENCY,
} from "../../../../services/stripe-products";

const resolveStripeLocale = (locale: AppLocale) =>
  locale === "en" ? "en" : "ja";
const resolveLifetimeCheckoutCurrency = (locale: AppLocale) =>
  locale === "en"
    ? PREMIUM_LIFETIME_USD_PRICE_CURRENCY
    : PREMIUM_LIFETIME_PRICE_CURRENCY;

export const POST: ApiHandler = async ({ request, locals, url }) => {
  const db = locals.db;
  const auth = createAuth(db, { requestOrigin: url.origin });
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;

  if (!userId) {
    httpError(401, "unauthorized");
  }

  const existingEntitlements = await listActiveEntitlementsForUser(db, userId);
  const hasLifetime = existingEntitlements.some(
    (entitlement) => entitlement.key === PREMIUM_LIFETIME_ENTITLEMENT_KEY,
  );

  if (hasLifetime) {
    return Response.json({ url: null, alreadyPurchased: true });
  }

  const body = (await request.json().catch(() => ({}))) as {
    returnPath?: string;
    locale?: string;
  };
  const returnPath =
    typeof body.returnPath === "string" && body.returnPath.startsWith("/")
      ? body.returnPath
      : "/me/settings";
  const successUrl = new URL(returnPath, url.origin);
  successUrl.searchParams.set("checkout", "success");
  const cancelUrl = new URL(returnPath, url.origin);
  cancelUrl.searchParams.set("checkout", "cancel");
  const userRecord = await db.query.user.findFirst({
    columns: { locale: true, stripeCustomerId: true },
    where: (user, { eq }) => eq(user.id, userId),
  });
  const checkoutLocale = isAppLocale(body.locale)
    ? body.locale
    : isAppLocale(userRecord?.locale)
      ? userRecord.locale
      : DEFAULT_LOCALE;

  const checkoutUrl = await createOneTimeCheckoutUrl({
    lookupKey: PREMIUM_LIFETIME_LOOKUP_KEY,
    userId,
    customerId: userRecord?.stripeCustomerId ?? null,
    customerEmail: session.user.email,
    successUrl: successUrl.toString(),
    cancelUrl: cancelUrl.toString(),
    entitlementKey: PREMIUM_LIFETIME_ENTITLEMENT_KEY,
    locale: resolveStripeLocale(checkoutLocale),
    currency: resolveLifetimeCheckoutCurrency(checkoutLocale),
  });

  if (!checkoutUrl) {
    httpError(500, "failed to create checkout session");
  }

  return Response.json({ url: checkoutUrl, alreadyPurchased: false });
};
