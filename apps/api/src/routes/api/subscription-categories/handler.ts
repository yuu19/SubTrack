import type { ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import { subscriptionCategoryTable } from "../../../db/schema";
import {
  listSubscriptionManagementItems,
  resolveCurrentPlanForUser,
} from "../../../services/subscription-management-items";
import {
  defaultSubscriptionColor,
  resolveSubscriptionColor,
} from "@subtrack/domain/subscription-colors";
import { httpError } from "../../../http";
import { z } from "zod/v4";

const categorySchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().optional(),
});

export const POST: ApiHandler = async ({ request, locals: { db } }) => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;
  if (!userId) httpError(401, "unauthorized request");

  const parsed = categorySchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) httpError(400, "invalid category");

  const currentPlan = await resolveCurrentPlanForUser(db, userId);
  if (!currentPlan.isPremium) {
    return Response.json(
      { error: "category_premium_required" },
      { status: 403 },
    );
  }

  await db.insert(subscriptionCategoryTable).values({
    userId,
    name: parsed.data.name,
    color: resolveSubscriptionColor(
      parsed.data.color,
      defaultSubscriptionColor,
    ),
  });

  return Response.json(await listSubscriptionManagementItems(db, userId));
};
