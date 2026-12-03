import type { ApiHandler } from "../../../../request-context";
import { httpError } from "../../../../http";
import { createAuth } from "../../../../auth/index";
import { listActiveEntitlementsForUser } from "../../../../services/entitlements";
import {
  UTF8_BOM,
  buildSubscriptionImportTemplateCsv,
  buildSubscriptionImportTemplateFilename,
} from "../../../../services/subscription-export";
import { getCurrentPlan } from "../../../../services/plan";

export const GET: ApiHandler = async ({ request, locals: { db } }) => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;
  if (!userId) httpError(401, "unauthorized request");

  const billingSubscriptions = await db.query.subscription.findMany({
    where: (subscription, { eq }) => eq(subscription.referenceId, userId),
  });
  const entitlements = await listActiveEntitlementsForUser(db, userId);
  const { currentPlan } = getCurrentPlan(billingSubscriptions, entitlements);
  if (!currentPlan.isPremium) httpError(403, "premium plan required");

  return new Response(`${UTF8_BOM}${buildSubscriptionImportTemplateCsv()}`, {
    headers: {
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="${buildSubscriptionImportTemplateFilename()}"`,
      "content-type": "text/csv; charset=utf-8",
    },
  });
};
