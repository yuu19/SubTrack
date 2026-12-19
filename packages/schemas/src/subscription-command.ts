import { hasAtMostTwoDecimalPlaces, maxSubscriptionAmount } from "@subtrack/domain/subscription-amount";
import { z } from "zod";
import { BILLING_CYCLES } from "@subtrack/domain/billing-dates";
import {
  CANCELLATION_METHODS,
  DEFAULT_SUBSCRIPTION_CURRENCY,
  SUPPORTED_CURRENCIES,
} from "@subtrack/domain/constant";
import {
  defaultSubscriptionIconType,
  defaultSubscriptionIconValue,
  subscriptionIconTypes,
} from "@subtrack/domain/subscription-icons";
import { findServiceTemplate } from "@subtrack/domain/service-templates";
import { isValidDateString } from "@subtrack/domain/time-zone";

export const subscriptionIdSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
const date = z
  .string()
  .refine(isValidDateString, "Expected a valid YYYY-MM-DD date");
const nullableText = (max: number) =>
  z.string().trim().max(max).nullable().default(null);
const nullableHttpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (value === "") return true;
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "Expected an HTTPS URL")
  .nullable()
  .default(null);

const writeShape = {
  serviceName: z.string().min(1),
  amount: z
    .number()
    .min(0)
    .max(maxSubscriptionAmount)
    .refine(
      hasAtMostTwoDecimalPlaces,
      "Expected at most two decimal places",
    ),
  cycle: z.enum(BILLING_CYCLES),
  currency: z.enum(SUPPORTED_CURRENCIES).default(DEFAULT_SUBSCRIPTION_CURRENCY),
  firstPaymentDate: date.nullable().default(null),
  firstScheduledBillingDate: date,
  billingDay: z.number().int().min(1).max(31).nullable().default(null),
  categoryId: subscriptionIdSchema.nullable().default(null),
  paymentMethodId: subscriptionIdSchema.nullable().default(null),
  serviceTemplateId: nullableText(100),
  planName: nullableText(120),
  serviceUrl: nullableHttpsUrl,
  priceEditedByUser: z.boolean().default(false),
  iconType: z.enum(subscriptionIconTypes).default(defaultSubscriptionIconType),
  iconValue: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .default(defaultSubscriptionIconValue),
  notifyDaysBefore: z.number().int().min(0).max(365).optional(),
  cancellationUrl: nullableHttpsUrl,
  cancellationMethod: z.enum(CANCELLATION_METHODS).nullable().default(null),
  cancellationMemo: nullableText(1000),
  cancellationDeadlineMemo: nullableText(500),
};

export const subscriptionWriteSchema = z
  .object(writeShape)
  .superRefine((value, ctx) => {
    if (
      value.iconType === "templateImage" &&
      !findServiceTemplate(value.iconValue)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["iconValue"],
        message: "Unknown template icon",
      });
    }
  });

export type SubscriptionWriteInput = z.output<typeof subscriptionWriteSchema>;
export const subscriptionUpdateCommandSchema = z.object({
  id: subscriptionIdSchema,
  subscription: subscriptionWriteSchema,
});
export const subscriptionIdCommandSchema = z.object({
  id: subscriptionIdSchema,
});

// Patches must not apply defaults: an omitted field must not overwrite a stored value.
export const subscriptionPatchSchema = z
  .object({
    ...writeShape,
    currency: writeShape.currency.removeDefault(),
    firstPaymentDate: writeShape.firstPaymentDate.removeDefault(),
    billingDay: writeShape.billingDay.removeDefault(),
    categoryId: writeShape.categoryId.removeDefault(),
    paymentMethodId: writeShape.paymentMethodId.removeDefault(),
    serviceTemplateId: writeShape.serviceTemplateId.removeDefault(),
    planName: writeShape.planName.removeDefault(),
    serviceUrl: writeShape.serviceUrl.removeDefault(),
    priceEditedByUser: writeShape.priceEditedByUser.removeDefault(),
    iconType: writeShape.iconType.removeDefault(),
    iconValue: writeShape.iconValue.removeDefault(),
    cancellationUrl: writeShape.cancellationUrl.removeDefault(),
    cancellationMethod: writeShape.cancellationMethod.removeDefault(),
    cancellationMemo: writeShape.cancellationMemo.removeDefault(),
    cancellationDeadlineMemo:
      writeShape.cancellationDeadlineMemo.removeDefault(),
  })
  .partial()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field",
  );

export type SubscriptionPatchInput = z.output<typeof subscriptionPatchSchema>;
