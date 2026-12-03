import { trackedSubscriptionTable } from "../db/schema";

export type ExportableTrackedSubscription = Pick<
  typeof trackedSubscriptionTable.$inferSelect,
  | "serviceName"
  | "cycle"
  | "amount"
  | "currency"
  | "firstPaymentDate"
  | "firstScheduledBillingDate"
  | "billingDay"
  | "notifyDaysBefore"
  | "status"
  | "canceledAt"
  | "cancellationMethod"
> & {
  categoryName?: string | null;
  paymentMethodName?: string | null;
};

export const SUBSCRIPTION_EXPORT_HEADERS = [
  "service_name",
  "category",
  "payment_method",
  "billing_cycle",
  "amount",
  "currency",
  "first_payment_date",
  "first_scheduled_billing_date",
  "billing_day_rule",
  "billing_day",
  "notify_days_before",
  "status",
  "canceled_at",
  "cancellation_method",
] as const;

export const UTF8_BOM = "\uFEFF";

const escapeCsvCell = (value: unknown) => {
  const normalized = value === null || value === undefined ? "" : String(value);

  if (/["\r\n,]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }

  return normalized;
};

export const buildSubscriptionExportCsv = (
  subscriptions: ExportableTrackedSubscription[],
) => {
  const rows = subscriptions.map((subscription) =>
    [
      subscription.serviceName,
      subscription.categoryName,
      subscription.paymentMethodName,
      subscription.cycle,
      subscription.amount,
      subscription.currency,
      subscription.firstPaymentDate,
      subscription.firstScheduledBillingDate,
      subscription.billingDay === null ? "last_day" : "fixed_day",
      subscription.billingDay,
      subscription.notifyDaysBefore,
      subscription.status,
      subscription.canceledAt instanceof Date
        ? subscription.canceledAt.toISOString()
        : subscription.canceledAt,
      subscription.cancellationMethod,
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return [SUBSCRIPTION_EXPORT_HEADERS.join(","), ...rows].join("\r\n");
};

export const buildSubscriptionExportFilename = (now = new Date()) =>
  `subtrack-subscriptions-${now.toISOString().slice(0, 10)}.csv`;

export const buildSubscriptionImportTemplateCsv = () =>
  `${SUBSCRIPTION_EXPORT_HEADERS.join(",")}\r\n`;

export const buildSubscriptionImportTemplateFilename = () =>
  "subtrack-import-template.csv";
