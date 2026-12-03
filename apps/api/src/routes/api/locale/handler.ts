import type { ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import { APP_LOCALES, type AppLocale } from "@subtrack/domain/constant";
import {
  SUBTRACK_LOCALE_COOKIE,
  SUBTRACK_LOCALE_COOKIE_MAX_AGE,
} from "@subtrack/domain/locale-routing";
import { user } from "../../../db/schema";
import { httpError } from "../../../http";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";

const localeSchema = z.object({
  locale: z.enum(APP_LOCALES),
});

export const POST: ApiHandler = async ({
  request,
  cookies,
  locals: { db },
}) => {
  const body = await request.json().catch(() => null);
  const parsed = localeSchema.safeParse(body);
  if (!parsed.success) httpError(400, "invalid locale");

  const locale = parsed.data.locale as AppLocale;
  cookies.set(SUBTRACK_LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: SUBTRACK_LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
  });

  let userId: string | undefined;
  try {
    const auth = createAuth(db);
    const session = await auth.api.getSession({
      headers: request.headers,
    });
    userId = session?.user.id;
  } catch {
    return Response.json(
      {
        ok: false,
        persistedUser: false,
        persistedCookie: true,
        error: "user_locale_persist_failed",
      },
      { status: 500 },
    );
  }
  if (!userId) {
    return Response.json({
      ok: true,
      persistedUser: false,
      persistedCookie: true,
    });
  }

  try {
    await db.update(user).set({ locale }).where(eq(user.id, userId));
  } catch {
    return Response.json(
      {
        ok: false,
        persistedUser: false,
        persistedCookie: true,
        error: "user_locale_persist_failed",
      },
      { status: 500 },
    );
  }

  return Response.json({
    ok: true,
    persistedUser: true,
    persistedCookie: true,
  });
};
