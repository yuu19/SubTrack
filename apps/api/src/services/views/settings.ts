import type { ApiEvent } from "../../request-context";
import { createAuth } from "../../auth";
import { listActiveEntitlementsForUser } from "../entitlements";
import { getCurrentPlan } from "../plan";
import { listSubscriptionManagementItems } from "../subscription-management-items";

export const load = async ({ locals, request, url }: ApiEvent) => {
  const { db } = locals;
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY ?? "";
  if (!db) {
    const { currentPlan } = getCurrentPlan([]);
    return {
      subscription: null,
      currentPlan,
      vapidPublicKey,
      hasPushSubscription: false,
      categories: [],
      paymentMethods: [],
    };
  }

  const { user } =
    (await createAuth(db, { requestOrigin: url.origin }).api.getSession({
      headers: request.headers,
    })) ?? {};
  if (!user) {
    const { currentPlan } = getCurrentPlan([]);
    return {
      subscription: null,
      currentPlan,
      vapidPublicKey,
      hasPushSubscription: false,
      categories: [],
      paymentMethods: [],
    };
  }

  const subscriptions = await db.query.subscription.findMany({
    where: (subscription, { eq }) => eq(subscription.referenceId, user.id),
  });
  const entitlements = await listActiveEntitlementsForUser(db, user.id);
  const hasPushSubscription = Boolean(
    await db.query.pushSubscriptionTable.findFirst({
      columns: {
        id: true,
      },
      where: (pushSubscription, { eq }) => eq(pushSubscription.userId, user.id),
    }),
  );

  const { subscription, currentPlan } = getCurrentPlan(
    subscriptions,
    entitlements,
  );
  const { categories, paymentMethods } = await listSubscriptionManagementItems(
    db,
    user.id,
  );

  return {
    subscription,
    currentPlan,
    vapidPublicKey,
    hasPushSubscription,
    categories,
    paymentMethods,
  };
};
