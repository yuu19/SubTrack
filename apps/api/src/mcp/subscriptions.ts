import { getLocalDateString } from "@subtrack/domain/time-zone";
import {
  type SubscriptionWriteInput,
} from "@subtrack/schemas/subscription-command";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Db } from "../request-context";
import { createSubscriptionOnce } from "../services/subscriptions/idempotency";
import { resolveUserNotificationConfig } from "../services/user-notification-config";
import {
  listSubscriptions,
  SubscriptionCommandError,
} from "../services/views/subscriptions";

import { evaluateCandidates, matchesSubscription, maxCandidates, previewInput, toolResult } from "./candidates";

const maxPreviews = 100;
const previewLifetimeMs = 15 * 60_000;
type Preview = {
  expiresAt: number;
  ready: Map<number, SubscriptionWriteInput>;
  created: Map<number, number>;
};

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
          inputSchema: previewInput,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
        },
        async ({ subscriptions }) => {
          const { candidates, ready } = evaluateCandidates(
            subscriptions,
            await listSubscriptions(db, userId),
            await getBillingToday(),
          );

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
