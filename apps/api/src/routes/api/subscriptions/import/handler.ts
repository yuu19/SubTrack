import type { ApiHandler, Db } from "../../../../request-context";
import { desc, eq } from "drizzle-orm";
import { createAuth } from "../../../../auth/index";
import {
  csvImportApiCopy,
  resolveRequestLocale,
} from "@subtrack/domain/i18n-copy";
import { listActiveEntitlementsForUser } from "../../../../services/entitlements";
import { trackedSubscriptionTable } from "../../../../db/schema";
import { getCurrentPlan } from "../../../../services/plan";
import { importSubscriptionsFromCsv } from "../../../../services/subscription-import";
import { listSubscriptionManagementItems } from "../../../../services/subscription-management-items";

const MAX_IMPORT_BYTES = 512 * 1024;
type CsvImportApiMessages = (typeof csvImportApiCopy)["ja"];
type CsvTextResult = { csv: string } | { error: Response };
type PremiumUserResult =
  | {
      userId: string;
      defaultNotifyDaysBefore: number;
    }
  | { error: Response };

const getCsvText = async (
  request: Request,
  copy: CsvImportApiMessages,
): Promise<CsvTextResult> => {
  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file === "string" || typeof file.text !== "function") {
    return {
      error: Response.json({ message: copy.fileRequired }, { status: 400 }),
    };
  }
  if (typeof file.size === "number" && file.size > MAX_IMPORT_BYTES) {
    return {
      error: Response.json({ message: copy.fileTooLarge }, { status: 400 }),
    };
  }
  return { csv: await file.text() };
};

const requirePremiumUser = async (
  db: Db,
  request: Request,
  copy: CsvImportApiMessages,
): Promise<PremiumUserResult> => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id;
  if (!userId)
    return {
      error: Response.json({ message: copy.loginRequired }, { status: 401 }),
    };

  const [billingSubscriptions, entitlements, userRecord] = await Promise.all([
    db.query.subscription.findMany({
      where: (subscription, { eq }) => eq(subscription.referenceId, userId),
    }),
    listActiveEntitlementsForUser(db, userId),
    db.query.user.findFirst({
      columns: { defaultNotifyDaysBefore: true },
      where: (user, { eq }) => eq(user.id, userId),
    }),
  ]);
  const { currentPlan } = getCurrentPlan(billingSubscriptions, entitlements);
  if (!currentPlan.isPremium) {
    return {
      error: Response.json({ message: copy.premiumRequired }, { status: 403 }),
    };
  }

  return {
    userId,
    defaultNotifyDaysBefore: userRecord?.defaultNotifyDaysBefore ?? 3,
  };
};

export const POST: ApiHandler = async ({
  request,
  cookies,
  locals: { db },
}) => {
  const locale = resolveRequestLocale(request, cookies);
  const copy = csvImportApiCopy[locale];
  const userResult = await requirePremiumUser(db, request, copy);
  if ("error" in userResult) return userResult.error;
  const { userId, defaultNotifyDaysBefore } = userResult;
  const csvResult = await getCsvText(request, copy);
  if ("error" in csvResult) return csvResult.error;
  const { csv } = csvResult;

  const result = await importSubscriptionsFromCsv({
    db,
    userId,
    csv,
    defaultNotifyDaysBefore,
  });

  if (
    result.preview.errors.length > 0 ||
    result.preview.summary.errorRows > 0
  ) {
    return Response.json(
      { preview: result.preview, imported: 0 },
      { status: 400 },
    );
  }

  const [subscriptions, managementItems] = await Promise.all([
    db
      .select()
      .from(trackedSubscriptionTable)
      .where(eq(trackedSubscriptionTable.userId, userId))
      .orderBy(desc(trackedSubscriptionTable.createdAt)),
    listSubscriptionManagementItems(db, userId),
  ]);

  return Response.json({
    imported: result.imported,
    createdCategories: result.createdCategories,
    createdPaymentMethods: result.createdPaymentMethods,
    preview: result.preview,
    subscriptions,
    categories: managementItems.categories,
    paymentMethods: managementItems.paymentMethods,
  });
};
