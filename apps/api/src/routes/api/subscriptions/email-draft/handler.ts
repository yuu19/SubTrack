import {
  emailDraftInputSchema,
  maxEmailDraftRequestBytes,
} from "@subtrack/schemas/subscription-email-draft";
import { createAuth } from "../../../../auth/index";
import { httpError } from "../../../../http";
import type { ApiHandler } from "../../../../request-context";
import { getLocalDateString } from "@subtrack/domain/time-zone";
import { extractEmailContractDrafts } from "../../../../services/email-contract-drafts";
import { resolveUserNotificationConfig } from "../../../../services/user-notification-config";
import {
  emailDraftLimits,
  reserveImageDraft,
} from "../../../../services/image-draft-limits";

async function readExcerpts(request: Request) {
  if (
    !/^application\/json\s*(;|$)/i.test(
      request.headers.get("content-type") ?? "",
    )
  )
    httpError(415);
  if (Number(request.headers.get("content-length")) > maxEmailDraftRequestBytes)
    httpError(413);
  const reader = request.body?.getReader();
  if (!reader) httpError(400);
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxEmailDraftRequestBytes) {
      await reader.cancel();
      httpError(413);
    }
    text += decoder.decode(value, { stream: true });
  }
  let body: unknown;
  try {
    body = JSON.parse(text + decoder.decode());
  } catch {
    httpError(400);
  }
  const parsed = emailDraftInputSchema.safeParse(body);
  if (!parsed.success) httpError(400);
  return [...new Set(parsed.data.excerpts)];
}

export const POST: ApiHandler = async ({ request, env, locals }) => {
  const session = await createAuth(locals.db).api.getSession({
    headers: request.headers,
  });
  if (!session?.user.id) httpError(401);
  const limits = emailDraftLimits(env);
  if (!limits) httpError(503);
  const excerpts = await readExcerpts(request);
  const { timeZone } = await resolveUserNotificationConfig(
    locals.db,
    session.user.id,
  );
  const asOf = getLocalDateString(new Date(), timeZone);
  if (!(await reserveImageDraft(env.DB, session.user.id, limits)))
    httpError(429);

  return extractEmailContractDrafts(env.OPENAI_API_KEY, excerpts, asOf);
};
