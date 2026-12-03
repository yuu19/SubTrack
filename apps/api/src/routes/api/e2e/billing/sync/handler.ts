import type { ApiHandler } from "../../../../../request-context";
import { httpError } from "../../../../../http";
import { createAuth } from "../../../../../auth/index";
import { isE2EBillingTestHelpersEnabled } from "../../../../../services/billing-clock";
import { syncStripeSubscriptionForE2E } from "../../../../../services/billing-e2e";
import { getStripeClient } from "../../../../../services/stripe";

export const POST: ApiHandler = async ({ request, locals, url }) => {
  if (!isE2EBillingTestHelpersEnabled()) {
    httpError(404, "not found");
  }

  const stripeClient = getStripeClient();
  if (!stripeClient) {
    httpError(500, "stripe is not configured");
  }

  const auth = createAuth(locals.db, { requestOrigin: url.origin });
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;
  if (!userId) {
    httpError(401, "unauthorized");
  }

  const body = (await request.json().catch(() => null)) as {
    subscriptionId?: unknown;
    planName?: unknown;
  } | null;
  const subscriptionId =
    typeof body?.subscriptionId === "string" ? body.subscriptionId : "";
  if (!subscriptionId) {
    httpError(400, "subscriptionId is required");
  }

  const result = await syncStripeSubscriptionForE2E({
    db: locals.db,
    stripeClient,
    userId,
    subscriptionId,
    planName: typeof body?.planName === "string" ? body.planName : undefined,
  });

  return Response.json(result);
};
