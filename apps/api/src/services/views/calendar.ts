import type { ApiEvent } from "../../request-context";
import { and, desc, eq } from "drizzle-orm";
import { createAuth } from "../../auth/index";
import { trackedSubscriptionTable } from "../../db/schema";
import {
  listSubscriptionManagementItems,
  resolveCurrentPlanForUser,
} from "../subscription-management-items";
import { DEFAULT_LOCALE } from "@subtrack/domain/constant";
import {
  getLocalePrefix,
  localizePathname,
} from "@subtrack/domain/locale-routing";
import { redirect } from "@sveltejs/kit";

export const load = async ({ locals, request, url }: ApiEvent) => {
  const db = locals.db;
  if (!db) {
    return {
      subscriptions: [],
      categories: [],
      paymentMethods: [],
      currentPlan: null,
    };
  }

  const auth = createAuth(db);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    redirect(
      303,
      localizePathname("/", getLocalePrefix(url.pathname) ?? DEFAULT_LOCALE),
    );
  }
  const userId = session.user.id;

  const subscriptions =
    userId !== undefined
      ? await db
          .select()
          .from(trackedSubscriptionTable)
          .where(
            and(
              eq(trackedSubscriptionTable.userId, userId),
              eq(trackedSubscriptionTable.status, "active"),
            ),
          )
          .orderBy(desc(trackedSubscriptionTable.createdAt))
      : [];
  const { categories, paymentMethods } = await listSubscriptionManagementItems(
    db,
    userId,
  );
  const currentPlan = await resolveCurrentPlanForUser(db, userId);

  return { subscriptions, categories, paymentMethods, currentPlan };
};
