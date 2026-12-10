import { BILLING_CYCLES } from "@subtrack/domain/billing-dates";
import { SUPPORTED_CURRENCIES } from "@subtrack/domain/constant";
import { getLocalDateString } from "@subtrack/domain/time-zone";
import {
  subscriptionWriteSchema,
  type SubscriptionWriteInput,
} from "@subtrack/schemas/subscription-command";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Db } from "../request-context";
import { createSubscriptionOnce } from "../routes/v1/idempotency";
import { resolveUserNotificationConfig } from "../services/user-notification-config";
import {
  listSubscriptions,
  SubscriptionCommandError,
} from "../services/views/subscriptions";

const maxCandidates = 20;
const maxPreviews = 100;
const previewLifetimeMs = 15 * 60_000;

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
  firstPaymentDate: z.iso
    .date()
    .nullish()
    .describe("Actual first payment date, if known"),
});

type AccountSubscription = Pick<
  Awaited<ReturnType<typeof listSubscriptions>>[number],
  "serviceName" | "planName"
>;

type Preview = {
  expiresAt: number;
  ready: Map<number, SubscriptionWriteInput>;
  created: Map<number, number>;
};

const normalizeName = (name: string | null | undefined) =>
  name?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase() ?? "";

function matchesSubscription(a: AccountSubscription, b: AccountSubscription) {
  const firstPlan = normalizeName(a.planName);
  const secondPlan = normalizeName(b.planName);
  return (
    normalizeName(a.serviceName) === normalizeName(b.serviceName) &&
    (!firstPlan || !secondPlan || firstPlan === secondPlan)
  );
}

function toolResult(data: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
    ...(isError ? { isError } : {}),
  };
}

export function createSubscriptionMcp(db: Db, userId: string) {
  const previews = new Map<string, Preview>();
  const getBillingToday = async () => {
    const { timeZone } = await resolveUserNotificationConfig(db, userId);
    return getLocalDateString(new Date(), timeZone);
  };
  // Serialize creations on the single-account preview server, including calls
  // from different previews that resolve to the same service and plan.
  let pendingWrite: Promise<unknown> = Promise.resolve();

  return createMcpHandler(
    () => {
      const server = new McpServer({
        name: "subtrack-subscriptions-preview",
        version: "0.1.0",
      });

      server.registerTool(
        "preview_subscriptions",
        {
          title: "Review subscription candidates",
          description:
            "Validate subscription fields and check for matching records in SubTrack. Ask before sending candidate data to SubTrack. Only send the structured fields shown to the user. Use null or omit facts that are unknown.",
          inputSchema: z.strictObject({
            subscriptions: z.array(candidateSchema).min(1).max(maxCandidates),
          }),
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
        },
        async ({ subscriptions }) => {
          const existing: AccountSubscription[] = await listSubscriptions(
            db,
            userId,
          );
          const today = await getBillingToday();
          const ready = new Map<number, SubscriptionWriteInput>();
          const candidates = subscriptions.map((candidate, index) => {
            const candidateId = index + 1;
            const { nextBillingDate, billingDay, ...fields } = candidate;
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
            if (nextBillingDate && nextBillingDate < today) {
              fieldsToReview.push("nextBillingDate");
            }
            if (
              fields.firstPaymentDate &&
              nextBillingDate &&
              fields.firstPaymentDate > nextBillingDate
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

          if (ready.size === 0)
            return toolResult({ previewId: null, candidates });

          const now = Date.now();
          for (const [id, preview] of previews) {
            if (preview.expiresAt <= now) previews.delete(id);
          }
          if (previews.size === maxPreviews) {
            const oldest = previews.keys().next();
            if (!oldest.done) previews.delete(oldest.value);
          }

          const previewId = crypto.randomUUID();
          previews.set(previewId, {
            expiresAt: now + previewLifetimeMs,
            ready,
            created: new Map(),
          });
          return toolResult({ previewId, candidates });
        },
      );

      server.registerTool(
        "create_subscriptions",
        {
          title: "Save confirmed subscriptions",
          description:
            "Save selected ready candidates from a recent preview as tracked SubTrack records. Call only after the user explicitly approves the displayed records. Pass their candidate IDs and the preview ID.",
          inputSchema: z.strictObject({
            previewId: z.uuid(),
            candidateIds: z
              .array(z.number().int().min(1).max(maxCandidates))
              .min(1)
              .max(maxCandidates),
          }),
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            openWorldHint: false,
            idempotentHint: true,
          },
        },
        ({ previewId, candidateIds }) => {
          const write = pendingWrite.then(async () => {
            const preview = previews.get(previewId);
            if (!preview || preview.expiresAt <= Date.now()) {
              return toolResult({ error: "preview_expired" }, true);
            }
            const uniqueIds = [...new Set(candidateIds)];
            const selected = uniqueIds.flatMap((candidateId) => {
              const input = preview.ready.get(candidateId);
              return input ? [{ candidateId, input }] : [];
            });
            if (selected.length !== uniqueIds.length) {
              return toolResult({ error: "candidate_not_ready" }, true);
            }

            const existing = await listSubscriptions(db, userId);
            const today = await getBillingToday();
            const results = [];
            for (const { candidateId, input } of selected) {
              const subscriptionId = preview.created.get(candidateId);
              if (subscriptionId !== undefined) {
                results.push({
                  candidateId,
                  status: "already_created",
                  subscriptionId,
                });
                continue;
              }
              if (input.firstScheduledBillingDate < today) {
                results.push({
                  candidateId,
                  status: "blocked",
                  reason: "past_billing_date",
                });
                continue;
              }
              if (existing.some((row) => matchesSubscription(row, input))) {
                results.push({ candidateId, status: "possible_duplicate" });
                continue;
              }

              try {
                const result = await createSubscriptionOnce(
                  db,
                  userId,
                  `mcp:${previewId}:${candidateId}`,
                  input,
                );
                if (result.outcome !== "created") {
                  results.push({
                    candidateId,
                    status: "blocked",
                    reason: result.outcome,
                  });
                  continue;
                }
                preview.created.set(candidateId, result.subscription.id);
                existing.push(result.subscription);
                results.push({
                  candidateId,
                  status: "created",
                  subscriptionId: result.subscription.id,
                });
              } catch (error) {
                if (!(error instanceof SubscriptionCommandError)) throw error;
                results.push({
                  candidateId,
                  status: "blocked",
                  reason: error.code,
                });
              }
            }
            return toolResult({ results });
          });

          pendingWrite = write.catch(() => undefined);
          return write;
        },
      );

      return server;
    },
    { maxRequestBodySize: 32 * 1024 },
  );
}
