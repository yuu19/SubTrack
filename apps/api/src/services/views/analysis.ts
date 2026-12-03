import type { ApiEvent, Db } from "../../request-context";
import { createAuth } from "../../auth/index";
import {
  buildSubscriptionAnalytics,
  emptySubscriptionAnalytics,
} from "@subtrack/domain/subscription-analytics";
import { resolveSubscriptionColor } from "@subtrack/domain/subscription-colors";
import { listSubscriptionManagementItems } from "../subscription-management-items";

export const load = async ({ locals, request }: ApiEvent) => {
  const auth = createAuth(locals.db, {
    requestOrigin: new URL(request.url).origin,
  });
  const session = await auth.api.getSession({ headers: request.headers });
  return readAnalysis(locals.db, session?.user.id);
};

export async function readAnalysis(db: Db, userId?: string) {
  if (!userId) {
    return {
      analytics: emptySubscriptionAnalytics(),
    };
  }

  const subscriptions = await db.query.trackedSubscriptionTable.findMany({
    columns: {
      id: true,
      serviceName: true,
      color: true,
      iconType: true,
      iconValue: true,
      categoryId: true,
      paymentMethodId: true,
      cycle: true,
      amount: true,
      currency: true,
    },
    where: (trackedSubscription, { and, eq }) =>
      and(
        eq(trackedSubscription.userId, userId),
        eq(trackedSubscription.status, "active"),
      ),
    orderBy: (trackedSubscription, { desc }) =>
      desc(trackedSubscription.createdAt),
  });
  const { categories, paymentMethods } = await listSubscriptionManagementItems(
    db,
    userId,
  );
  const categoryById = new Map(
    categories.map((category) => [category.id, category]),
  );
  const paymentMethodById = new Map(
    paymentMethods.map((paymentMethod) => [paymentMethod.id, paymentMethod]),
  );

  return {
    analytics: buildSubscriptionAnalytics(
      subscriptions.map((subscription) => {
        const category =
          subscription.categoryId !== null
            ? categoryById.get(subscription.categoryId)
            : null;
        const paymentMethod =
          subscription.paymentMethodId !== null
            ? paymentMethodById.get(subscription.paymentMethodId)
            : null;
        return {
          ...subscription,
          color: resolveSubscriptionColor(subscription.color),
          categoryName: category?.name ?? null,
          categoryColor: category
            ? resolveSubscriptionColor(category.color)
            : null,
          paymentMethodName: paymentMethod?.name ?? null,
        };
      }),
    ),
  };
}
