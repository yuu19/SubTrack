import { z } from "zod";

export const maxEmlFiles = 5;
export const maxEmlBytes = 1024 * 1024;
export const maxEmailExcerptLength = 4000;
// Includes JSON-escaping overhead for the capped excerpts.
export const maxEmailDraftRequestBytes = 128 * 1024;

export const emailDraftInputSchema = z.object({
  excerpts: z
    .array(z.string().trim().min(1).max(maxEmailExcerptLength))
    .min(1)
    .max(maxEmlFiles),
});
