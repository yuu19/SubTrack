import type { ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import {
  PAYMENT_METHOD_TYPES,
  type PaymentMethodType,
} from "@subtrack/domain/constant";
import { subscriptionPaymentMethodTable } from "../../../db/schema";
import {
  hasReachedFreePaymentMethodLimit,
  listSubscriptionManagementItems,
  resolveCurrentPlanForUser,
  resolvePaymentMethodType,
} from "../../../services/subscription-management-items";
import { httpError } from "../../../http";
import { z } from "zod/v4";

const paymentMethodSchema = z.object({
  name: z.string().trim().min(1).max(40),
  type: z.enum(PAYMENT_METHOD_TYPES).optional(),
});

export const POST: ApiHandler = async ({ request, locals: { db } }) => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;
  if (!userId) httpError(401, "unauthorized request");

  const parsed = paymentMethodSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) httpError(400, "invalid payment method");

  const currentPlan = await resolveCurrentPlanForUser(db, userId);
  if (
    !currentPlan.isPremium &&
    (await hasReachedFreePaymentMethodLimit(db, userId))
  ) {
    return Response.json(
      { error: "payment_method_limit_reached" },
      { status: 403 },
    );
  }

  await db.insert(subscriptionPaymentMethodTable).values({
    userId,
    name: parsed.data.name,
    type: resolvePaymentMethodType(
      parsed.data.type as PaymentMethodType | undefined,
    ),
  });

  return Response.json(await listSubscriptionManagementItems(db, userId));
};
