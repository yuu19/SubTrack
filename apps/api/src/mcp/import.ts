import { needsScheduleConfirmation } from "@subtrack/domain/subscription-import";
import { getLocalDateString } from "@subtrack/domain/time-zone";
import { subscriptionWriteSchema } from "@subtrack/schemas/subscription-command";
import { eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { createAuth } from "../auth";
import { trackedSubscriptionTable } from "../db/schema";
import type { Db } from "../request-context";
import { createFingerprint, createSubscriptionOnce } from "../services/subscriptions/idempotency";
import { resolveUserNotificationConfig } from "../services/user-notification-config";
import { SubscriptionCommandError } from "../services/views/subscriptions";
import { evaluateCandidates, matchesSubscription, maxCandidates, previewInput, toolResult } from "./candidates";
import { createScope, type McpConfig } from "./oauth";
import { isMcpStagingAccount } from "./staging-policy";

const ttl = 15 * 60 * 1000;
const now = sql`cast(unixepoch('subsecond') * 1000 as integer)`;
const batchId = z.uuid({ version: "v4" });
const selection = z.array(z.number().int().min(1).max(maxCandidates)).min(1).max(maxCandidates)
  .refine((ids) => new Set(ids).size === ids.length);
export const createImportInput = z.strictObject({
  batchId: batchId.describe(
    "Use the same approved batch for retries. For finished, report each candidate separately, including partial success. On batch_unavailable stop retrying: earlier writes may have succeeded. Ask the user to check their subscription list if available before preparing missing candidates.",
  ),
});
const draft = z.strictObject({
  id: z.number().int().min(1).max(maxCandidates),
  input: previewInput.shape.subscriptions.element,
});
const drafts = z.array(draft).min(1).max(maxCandidates);
const approveInput = z.union([
  z.strictObject({ candidateIds: selection }),
  z.strictObject({ candidates: z.array(draft.extend({
    input: draft.shape.input.omit({ lastPaymentDate: true }),
    scheduleConfirmed: z.boolean().optional(),
  })).min(1).max(maxCandidates) }),
]);
const stored = z.array(z.strictObject({ id: z.number().int(), input: subscriptionWriteSchema }));
// Older pending batches contain complete write inputs, including null for month end.
function readDrafts(json: string): z.infer<typeof drafts> {
  const rows = JSON.parse(json);
  const pending = drafts.safeParse(rows);
  if (pending.success) return pending.data;
  return stored.parse(rows).map(({ id, input }) => ({
    id, input: {
      serviceName: input.serviceName, planName: input.planName,
      amount: input.amount, currency: input.currency, cycle: input.cycle,
      firstPaymentDate: input.firstPaymentDate, nextBillingDate: input.firstScheduledBillingDate,
      billingDay: input.billingDay ?? "last_day" as const,
    },
  }));
}

async function readApproval(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    bytes += chunk.value.byteLength;
    if (bytes > 32 * 1024) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}

type Batch = { candidates: string; approved_ids: string | null; expires_at: number };
type Account = { userId: string };
export type ImportPrincipal = Account & { grantId: string; accessId: string };
type BrowserPrincipal = Account & { sessionId: string };

const sessionCheck = (sessionId: string, userId: string, config: McpConfig) => sql`exists (
  select 1 from session s join user u on u.id = s.user_id
  where s.id = ${sessionId} and s.user_id = ${userId}
  and s.expires_at > ${now} and s.impersonated_by is null
  and coalesce(u.banned, 0) = 0 and u.email_verified = 1
  and lower(trim(u.email)) = ${config.stagingEmail?.trim().toLowerCase() ?? ""}
)`;

const grantCheck = (userId: string, config: McpConfig) => sql`exists (
  select 1 from oauth_consent g join oauth_client c on c.client_id = g.client_id
  where g.id = b.grant_id and g.user_id = ${userId}
    and g.client_id = ${config.clientId} and c.disabled = 0
    and ${createScope} in (select value from json_each(g.scopes))
    and ${config.resource} in (select value from json_each(g.resources))
)`;

const tokenCheck = (actor: ImportPrincipal, config: McpConfig) => sql`exists (
  select 1 from oauth_access_token t join session s on s.id = t.session_id
  join user u on u.id = s.user_id
  where t.id = ${actor.accessId} and t.user_id = ${actor.userId}
    and t.client_id = ${config.clientId} and t.revoked is null
    and t.confirmation is null and t.expires_at > ${now}
    and t.resources = json_array(${config.resource})
    and ${createScope} in (select value from json_each(t.scopes))
    and s.user_id = t.user_id and s.expires_at > ${now}
    and s.impersonated_by is null and coalesce(u.banned, 0) = 0
    and u.email_verified = 1 and lower(trim(u.email)) = ${config.stagingEmail?.trim().toLowerCase() ?? ""}
)`;

const owner = (id: string, actor: Account, config: McpConfig) => sql`
  b.id = ${id} and b.user_id = ${actor.userId} and b.expires_at > ${now}
  and ${grantCheck(actor.userId, config)}`;
const importOwner = (id: string, actor: ImportPrincipal, config: McpConfig) => sql`
  ${owner(id, actor, config)} and b.grant_id = ${actor.grantId} and ${tokenCheck(actor, config)}`;

async function subscriptionsFor(db: Db, userId: string) {
  return db.query.trackedSubscriptionTable.findMany({
    columns: { id: true, serviceName: true, planName: true },
    where: eq(trackedSubscriptionTable.userId, userId),
    orderBy: (t, { asc }) => asc(t.id),
  });
}

export async function prepareImport(
  db: Db, config: McpConfig, actor: ImportPrincipal, candidates: z.infer<typeof previewInput>["subscriptions"],
) {
  const { timeZone } = await resolveUserNotificationConfig(db, actor.userId);
  const { candidates: review } = evaluateCandidates(candidates, await subscriptionsFor(db, actor.userId), getLocalDateString(new Date(), timeZone));
  const pending = review.filter((item) => item.status !== "possible_duplicate")
    .map(({ candidateId }) => ({ id: candidateId, input: candidates[candidateId - 1] }));
  if (!pending.length) return toolResult({ status: "no_ready_candidates", candidates: review });
  // Pending data is inaccessible after expiry; each actual preparation purges expired snapshots.
  await db.run(sql`delete from mcp_import_batch where expires_at <= ${now}`);
  const id = crypto.randomUUID();
  const result = await db.get<{ expires_at: number }>(sql`
    insert into mcp_import_batch (id, user_id, grant_id, candidates, created_at, expires_at)
    select ${id}, ${actor.userId}, b.grant_id,
      ${JSON.stringify(pending)},
      ${now}, ${now} + ${ttl}
    from (select ${actor.grantId} as grant_id) b
    where ${grantCheck(actor.userId, config)} and ${tokenCheck(actor, config)}
      and (select count(*) from mcp_import_batch
        where user_id = ${actor.userId} and expires_at > ${now}) < 5
    returning expires_at`);
  if (!result) return toolResult({ status: "authorization_or_prepare_limit" }, true);
  return toolResult({ batchId: id, approvalUrl: config.origin + "/mcp-connect/import/" + id,
    expiresAt: new Date(result.expires_at).toISOString(), candidates: review });
}

const importKey = (id: string, candidateId: number) => `mcp-import:${id}:${candidateId}`;

// A receipt survives deletion. Match both the request and the original subscription
// to distinguish deleted rows from missing receipts, including after SQLite ID reuse.
async function readImportResults(db: Db, config: McpConfig, actor: BrowserPrincipal, id: string, batch: Batch) {
  const approved = stored.parse(JSON.parse(batch.candidates));
  const keys = await Promise.all(approved.map(async ({ id: candidateId, input }) => ({
    candidateId, ...await createFingerprint(importKey(id, candidateId), input),
  })));
  return db.all<{ id: number; status: "saved" | "deleted" | "unconfirmed" }>(sql`
    select json_extract(k.value, '$.candidateId') as id,
      case when r.key is null then 'unconfirmed'
           when s.id is null then 'deleted'
           else 'saved' end as status
    from mcp_import_batch b, json_each(${JSON.stringify(keys)}) k
    left join subscription_create_key r on r.user_id = b.user_id
      and r.key = json_extract(k.value, '$.keyHash')
      and r.request_hash = json_extract(k.value, '$.requestHash')
    left join tracked_subscription s on s.user_id = r.user_id
      and s.id = r.subscription_id and s.create_idempotency_key = r.key
    where ${owner(id, actor, config)} and ${sessionCheck(actor.sessionId, actor.userId, config)}
      and json_extract(k.value, '$.candidateId') in (select value from json_each(b.approved_ids))
    order by k.key`);
}

export async function browserImport(request: Request, db: Db, config: McpConfig, id: string) {
  if (!config.writeEnabled || !batchId.safeParse(id).success) return new Response(null, { status: 404 });
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405 });
  if (request.method === "POST" && request.headers.get("origin") !== config.origin)
    return new Response(null, { status: 403 });
  // Authenticate from the browser session cookie, not the tool's bearer credential.
  const login = await createAuth(db, { requestOrigin: config.origin }).api.getSession({
    headers: new Headers({ cookie: request.headers.get("cookie") ?? "" }),
  });
  if (!login || login.user.banned || login.session.impersonatedBy)
    return new Response(null, { status: 401 });
  if (!isMcpStagingAccount(config.stagingEmail, login.user))
    return new Response(null, { status: 404 });
  const actor: BrowserPrincipal = { userId: login.user.id, sessionId: login.session.id };
  const batch = await db.get<Batch>(sql`select b.candidates, b.approved_ids, b.expires_at
    from mcp_import_batch b where ${owner(id, actor, config)}
    and ${sessionCheck(actor.sessionId, actor.userId, config)}`);
  if (!batch) return new Response(null, { status: 404 });
  const candidates = readDrafts(batch.candidates);
  const { timeZone } = await resolveUserNotificationConfig(db, actor.userId);
  const today = getLocalDateString(new Date(), timeZone);
  if (request.method === "GET") {
    const approvedIds = batch.approved_ids ? selection.parse(JSON.parse(batch.approved_ids)) : null;
    const results = approvedIds ? await readImportResults(db, config, actor, id, batch) : null;
    if (approvedIds && results?.length !== approvedIds.length) return new Response(null, { status: 404 });
    return Response.json({ account: login.user.email, expiresAt: batch.expires_at, today,
      staging: Boolean(config.stagingEmail), approvedIds, results,
      candidates: candidates.map(({ id, input }) => {
        // Recheck dates on page load. Duplicate checks depend on the eventual selection.
        const [review] = evaluateCandidates([input], [], today).candidates;
        const fieldsToReview = "fieldsToReview" in review ? review.fieldsToReview : [];
        return { id, ...input, fieldsToReview };
      }),
    });
  }
  if (batch.approved_ids) return new Response(null, { status: 409 });
  const text = await readApproval(request);
  if (text === null) return new Response(null, { status: 413 });
  let approval: z.infer<typeof approveInput>;
  try { approval = approveInput.parse(JSON.parse(text)); }
  catch { return new Response(null, { status: 400 }); }
  const ids = "candidateIds" in approval ? approval.candidateIds : approval.candidates.map(row => row.id);
  const selected = "candidates" in approval ? approval.candidates : candidates.filter(row => ids.includes(row.id));
  if (!selection.safeParse(ids).success || !ids.every(id => candidates.some(row => row.id === id)))
    return new Response(null, { status: 400 });

  // Payment evidence belongs to the original draft, never to the browser payload.
  const originals = selected.map(row => candidates.find(candidate => candidate.id === row.id)!.input);
  const inputs = selected.map((row, index) => ({ ...row.input, lastPaymentDate: originals[index].lastPaymentDate }));
  const review = evaluateCandidates(inputs, await subscriptionsFor(db, actor.userId), today);
  const issues = [];
  for (const [index, item] of review.candidates.entries()) {
    const row = selected[index];
    const original = originals[index];
    if (item.status === "possible_duplicate") {
      issues.push({ id: row.id, status: item.status });
      continue;
    }
    const fields = new Set("fieldsToReview" in item ? item.fieldsToReview : []);
    if (needsScheduleConfirmation(original)) {
      if (!("scheduleConfirmed" in row && row.scheduleConfirmed === true)) fields.add("scheduleConfirmed");
    }
    if (fields.size) issues.push({ id: row.id, status: "needs_confirmation", fieldsToReview: [...fields] });
  }
  if (issues.length) return Response.json({ issues }, { status: 422 });
  // Evaluation uses sequential IDs. Preserve the original batch IDs for idempotency.
  const approved = Array.from(review.ready, ([index, input]) => ({ id: selected[index - 1].id, input }));
  const updated = await db.get<{ id: string }>(sql`
    update mcp_import_batch as b set candidates = ${JSON.stringify(approved)}, approved_ids = ${JSON.stringify(ids)}
    where ${owner(id, actor, config)} and b.approved_ids is null
      and ${sessionCheck(actor.sessionId, actor.userId, config)}
    returning id`);
  return new Response(null, { status: updated ? 204 : 409 });
}

export async function createImport(db: Db, config: McpConfig, actor: ImportPrincipal, id: string) {
  const scope = importOwner(id, actor, config);
  const batch = await db.get<Batch>(sql`select b.candidates, b.approved_ids, b.expires_at
    from mcp_import_batch b where ${scope}`);
  if (!batch) return toolResult({ status: "batch_unavailable" }, true);
  if (!batch.approved_ids) return toolResult({ status: "approval_required" }, true);
  const approved = selection.parse(JSON.parse(batch.approved_ids));
  const candidates = stored.parse(JSON.parse(batch.candidates));
  const { timeZone, defaultNotifyDaysBefore } = await resolveUserNotificationConfig(db, actor.userId);
  // Request-local only. Replays that already have receipts skip the initial read.
  let snapshot: Awaited<ReturnType<typeof subscriptionsFor>> | undefined;
  const results = [];
  for (const { id: candidateId, input } of candidates.filter((item) => approved.includes(item.id))) {
    // Same immutable candidate -> same receipt even if the Worker lost the original reply.
    // The receipt is reconciled before eligibility for a *new* write.
    const live = sql`exists (select 1 from mcp_import_batch b where ${scope}
      and ${candidateId} in (select value from json_each(b.approved_ids)))`;
    if (!(await db.get(sql`select 1 where ${live}`))) return toolResult({ status: "batch_unavailable" }, true);
    let snapshotGuard: SQL | undefined;
    try {
      const result = await createSubscriptionOnce(db, actor.userId, importKey(id, candidateId), input, async () => {
        // A cached match could have been renamed or deleted since the last insert.
        let duplicate = snapshot?.some((row) => matchesSubscription(row, input));
        if (!snapshot || duplicate) {
          snapshot = await subscriptionsFor(db, actor.userId);
          duplicate = snapshot.some((row) => matchesSubscription(row, input));
        }
        if (duplicate) throw new ImportStop("possible_duplicate");
        if (input.firstScheduledBillingDate < getLocalDateString(new Date(), timeZone)) throw new ImportStop("date_needs_review");
        // Verify the exact identity snapshot on the same SQLite statement as the
        // quota check and insert. A competing insert/edit can't pass the stale precheck.
        snapshotGuard = sql`(
          select json_group_array(json_array(s.id, s.service_name, s.plan_name))
          from (select id, service_name, plan_name from tracked_subscription
            where user_id = ${actor.userId} order by id) s
        ) = json(${JSON.stringify(snapshot.map((row) => [row.id, row.serviceName, row.planName]))})`;
        return {
          guard: sql`${live} and ${snapshotGuard}`,
          subscriptionCount: snapshot.length,
          defaultNotifyDaysBefore,
        };
      });
      if (result.outcome === "created" && snapshot && snapshotGuard) {
        const { id, serviceName, planName } = result.subscription;
        snapshot.push({ id, serviceName, planName });
      } else {
        // A replay or deleted receipt does not describe a new insert.
        snapshot = undefined;
      }
      results.push(result.outcome === "created"
        ? { candidateId, status: "created", subscriptionId: result.subscription.id }
        : { candidateId, status: result.outcome });
    } catch (error) {
      if (error instanceof ImportStop) { results.push({ candidateId, status: error.message }); continue; }
      if (!(error instanceof SubscriptionCommandError) || error.code !== "freeLimitReached") throw error;
      if (!(await db.get(sql`select 1 where ${live}`))) return toolResult({ status: "batch_unavailable" }, true);
      snapshot = await subscriptionsFor(db, actor.userId);
      results.push({ candidateId, status: snapshot.some((row) => matchesSubscription(row, input))
        ? "possible_duplicate"
        : snapshotGuard && (await db.get(sql`select 1 where ${snapshotGuard}`))
          ? "free_limit_reached" : "retry_same_batch" });
    }
  }
  return toolResult({ status: "finished", results });
}

class ImportStop extends Error {}
