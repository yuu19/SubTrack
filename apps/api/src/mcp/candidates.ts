import { BILLING_CYCLES } from "@subtrack/domain/billing-dates";
import { SUPPORTED_CURRENCIES } from "@subtrack/domain/constant";
import {
  subscriptionWriteSchema,
  type SubscriptionWriteInput,
} from "@subtrack/schemas/subscription-command";
import { z } from "zod";
import type { listSubscriptions } from "../services/views/subscriptions";

export const maxCandidates = 20;
const candidateSchema = z.strictObject({
  serviceName: z.string().trim().min(1).max(120),
  planName: z.string().trim().min(1).max(120).nullish(),
  amount: z
    .number()
    .min(0)
    .max(1_000_000)
    .nullish()
    .describe("Recurring price per billing cycle"),
  currency: z.enum(SUPPORTED_CURRENCIES).nullish(),
  cycle: z.enum(BILLING_CYCLES).nullish(),
  nextBillingDate: z.iso
    .date()
    .nullish()
    .describe("Next scheduled charge date, YYYY-MM-DD"),
  billingDay: z
    .union([z.number().int().min(1).max(31), z.literal("last_day")])
    .nullish()
    .describe(
      "Recurring charge day (1–31, capped at month end), or last_day. Omit if unknown.",
    ),
  lastPaymentDate: z.iso.date().nullish()
    .describe("Most recent actual payment, YYYY-MM-DD. Only for review suggestions. Never infer the first payment or next charge from this value."),
  firstPaymentDate: z.iso
    .date()
    .nullish()
    .describe("Actual first payment date, if known"),
});

type AccountSubscription = Pick<
  Awaited<ReturnType<typeof listSubscriptions>>[number],
  "serviceName" | "planName"
>;

const normalizeName = (name: string | null | undefined) =>
  name?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase() ?? "";

export function matchesSubscription(a: AccountSubscription, b: AccountSubscription) {
  const firstPlan = normalizeName(a.planName);
  const secondPlan = normalizeName(b.planName);
  return (
    normalizeName(a.serviceName) === normalizeName(b.serviceName) &&
    (!firstPlan || !secondPlan || firstPlan === secondPlan)
  );
}

export function toolResult(data: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
    ...(isError ? { isError } : {}),
  };
}

export const previewInput = z.strictObject({
  subscriptions: z.array(candidateSchema).min(1).max(maxCandidates),
});

export function evaluateCandidates(
  subscriptions: z.infer<typeof previewInput>["subscriptions"],
  accountSubscriptions: AccountSubscription[],
  today: string,
) {
  const existing: AccountSubscription[] = [...accountSubscriptions];
  const ready = new Map<number, SubscriptionWriteInput>();
  const candidates = subscriptions.map((candidate, index) => {
    const candidateId = index + 1;
    const { nextBillingDate, billingDay, lastPaymentDate, ...fields } = candidate;
    const details = { candidateId, ...candidate };
    const identity = {
      serviceName: fields.serviceName,
      planName: fields.planName ?? null,
    };
    if (existing.some((row) => matchesSubscription(row, identity))) {
      return { ...details, status: "possible_duplicate" };
    }

    const parsed = subscriptionWriteSchema.safeParse({
      ...fields,
      firstPaymentDate: fields.firstPaymentDate ?? null,
      currency: fields.currency ?? null,
      firstScheduledBillingDate: nextBillingDate,
      billingDay: billingDay === "last_day" ? null : billingDay,
    });
    const fieldsToReview = parsed.success
      ? []
      : parsed.error.issues.map(({ path }) =>
          path[0] === "firstScheduledBillingDate"
            ? "nextBillingDate"
            : String(path[0]),
        );
    if (billingDay == null) fieldsToReview.push("billingDay");
    if (lastPaymentDate && lastPaymentDate > today) fieldsToReview.push("lastPaymentDate");
    if (nextBillingDate && (nextBillingDate < today || (lastPaymentDate && nextBillingDate <= lastPaymentDate))) {
      fieldsToReview.push("nextBillingDate");
    }
    if (
      fields.firstPaymentDate &&
      ((lastPaymentDate && fields.firstPaymentDate > lastPaymentDate) ||
        (nextBillingDate && fields.firstPaymentDate > nextBillingDate))
    ) {
      fieldsToReview.push("firstPaymentDate");
    }
    if (!parsed.success || fieldsToReview.length > 0) {
      return {
        ...details,
        status: "needs_confirmation",
        fieldsToReview,
      };
    }

    ready.set(candidateId, parsed.data);
    existing.push(parsed.data);
    return { ...details, status: "ready" };
  });
  return { candidates, ready };
}
