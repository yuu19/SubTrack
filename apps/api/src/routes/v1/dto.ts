import type { SubscriptionAnalyticsSnapshot } from "@subtrack/domain/subscription-analytics";
import type {
  subscriptionCategoryTable,
  subscriptionPaymentMethodTable,
  trackedSubscriptionTable,
} from "../../db/schema";

type TrackedSubscription = typeof trackedSubscriptionTable.$inferSelect;
type Category = typeof subscriptionCategoryTable.$inferSelect;
type PaymentMethod = typeof subscriptionPaymentMethodTable.$inferSelect;

const imageEndpoint = (id: number) => `/api/subscription-icons/${id}`;

/** Keep tenant identifiers, internal object keys and delivery state out of v1. */
export const subscriptionDto = (row: TrackedSubscription) => ({
  id: row.id,
  serviceName: row.serviceName,
  serviceTemplateId: row.serviceTemplateId,
  planName: row.planName,
  serviceUrl: row.serviceUrl,
  priceEditedByUser: row.priceEditedByUser,
  status: row.status,
  color: row.color,
  icon:
    row.iconType === "image"
      ? { type: "image", value: imageEndpoint(row.id) }
      : { type: row.iconType, value: row.iconValue },
  amount: row.amount,
  currency: row.currency,
  cycle: row.cycle,
  firstPaymentDate: row.firstPaymentDate,
  firstScheduledBillingDate: row.firstScheduledBillingDate,
  billingDay: row.billingDay,
  notifyDaysBefore: row.notifyDaysBefore,
  categoryId: row.categoryId,
  paymentMethodId: row.paymentMethodId,
  cancellationUrl: row.cancellationUrl,
  cancellationMethod: row.cancellationMethod,
  cancellationMemo: row.cancellationMemo,
  cancellationDeadlineMemo: row.cancellationDeadlineMemo,
  tags: row.tags,
  canceledAt: row.canceledAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const categoryDto = (row: Category) => ({
  id: row.id,
  key: row.key,
  name: row.name,
  color: row.color,
});

export const paymentMethodDto = (row: PaymentMethod) => ({
  id: row.id,
  name: row.name,
  type: row.type,
});

const analyticsPeriodDto = (
  period: SubscriptionAnalyticsSnapshot["service"]["monthly"],
) => ({
  subscriptionCount: period.subscriptionCount,
  summaries: period.summaries.map((summary) => ({
    currency: summary.currency,
    total: summary.total,
    subscriptionCount: summary.subscriptionCount,
    items: summary.items.map((item) => ({
      subscriptionId: item.subscriptionId,
      label: item.serviceName,
      color: item.color,
      amount: item.amount,
      share: item.share,
      subscriptionCount: item.subscriptionCount,
      icon:
        item.iconType === "image"
          ? item.subscriptionId === null
            ? null
            : { type: "image", value: imageEndpoint(item.subscriptionId) }
          : item.iconType && item.iconValue
            ? { type: item.iconType, value: item.iconValue }
            : null,
    })),
  })),
});

const analyticsDimensionDto = (
  dimension: SubscriptionAnalyticsSnapshot["service"],
) => ({
  monthly: analyticsPeriodDto(dimension.monthly),
  yearly: analyticsPeriodDto(dimension.yearly),
});

export const analyticsDto = (snapshot: SubscriptionAnalyticsSnapshot) => ({
  service: analyticsDimensionDto(snapshot.service),
  category: analyticsDimensionDto(snapshot.category),
  paymentMethod: analyticsDimensionDto(snapshot.paymentMethod),
});
