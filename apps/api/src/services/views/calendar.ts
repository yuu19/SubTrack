import type { ApiEvent, Db } from "../../request-context";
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
import { redirectTo } from "../../http";
import { publicSubscriptionRow } from "./subscriptions";

export async function readCalendar(db: Db, userId: string) {
  const subscriptions = await db
    .select()
    .from(trackedSubscriptionTable)
    .where(
      and(
        eq(trackedSubscriptionTable.userId, userId),
        eq(trackedSubscriptionTable.status, "active"),
      ),
    )
    .orderBy(desc(trackedSubscriptionTable.createdAt));
  const { categories, paymentMethods } = await listSubscriptionManagementItems(
    db,
    userId,
  );
  const currentPlan = await resolveCurrentPlanForUser(db, userId);

  return { subscriptions: subscriptions.map(publicSubscriptionRow), categories, paymentMethods, currentPlan };
}

export const load = async ({ locals, request, url }: ApiEvent) => {
  const session = await createAuth(locals.db).api.getSession({
    headers: request.headers,
  });
  if (!session) {
    redirectTo(
      303,
      localizePathname("/", getLocalePrefix(url.pathname) ?? DEFAULT_LOCALE),
    );
  }
  return readCalendar(locals.db, session.user.id);
};
