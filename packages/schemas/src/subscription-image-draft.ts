import { z } from "zod";
import { BILLING_CYCLES } from "@subtrack/domain/billing-dates";
import { SUPPORTED_CURRENCIES } from "@subtrack/domain/constant";
import { isValidDateString } from "@subtrack/domain/time-zone";

export const maxContractDraftsPerAccountPerDay = 3;
export const maxImageBytes = 4 * 1024 * 1024;
export const imageTypes = ["image/png", "image/jpeg", "image/webp"];
const date = z.string().refine(isValidDateString).nullable();
const amount = z.number().min(0).max(1000000).nullable();
export const imageDraftSchema = z.object({
  serviceName: z.string().max(160).nullable(),
  planName: z.string().max(120).nullable(),
  recurringAmount: amount,
  currentCharge: amount,
  currency: z.enum(SUPPORTED_CURRENCIES).nullable(),
  cycle: z.enum(BILLING_CYCLES).nullable(),
  firstPayment: date,
  nextBilling: date,
  previousPayment: date,
  trialEnd: date,
  contractStart: date,
  receiptIssued: date,
});
export type ImageDraft = z.infer<typeof imageDraftSchema>;
export const extractionSchema = z.object({
  contracts: z.array(imageDraftSchema).max(12),
});
