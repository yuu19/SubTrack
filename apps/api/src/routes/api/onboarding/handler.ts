import type { ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import { user } from "../../../db/schema";
import { httpError } from "../../../http";
import { eq } from "drizzle-orm";

export const POST: ApiHandler = async ({ request, locals: { db } }) => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({
    headers: request.headers,
  });
  const userId = session?.user.id;
  if (!userId) httpError(401, "unauthorized request");

  const body = (await request.json().catch(() => ({}))) as {
    completed?: unknown;
  } | null;
  const completed = body?.completed ?? true;
  if (completed !== true) httpError(400, "invalid payload");

  await db
    .update(user)
    .set({ onboardingCompleted: true })
    .where(eq(user.id, userId));

  return Response.json({ ok: true });
};
