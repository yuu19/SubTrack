import type { ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import {
  APP_LOCALES,
  NOTIFICATION_METHODS,
  PUSH_PREVIEW_MODES,
  type PushPreviewMode,
  THEMES,
  type AppLocale,
  type NotificationMethod,
  type Themes,
} from "@subtrack/domain/constant";
import { user } from "../../../db/schema";
import { isValidNotifyTime, isValidTimeZone } from "@subtrack/domain/time-zone";
import { httpError } from "../../../http";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";

const configSchema = z
  .object({
    expectedUserId: z.string().min(1).optional(),
    locale: z.enum(APP_LOCALES).optional(),
    timeZone: z.string().refine(isValidTimeZone).optional(),
    activeTheme: z.enum(THEMES).optional(),
    defaultNotifyDaysBefore: z.number().int().min(0).max(365).optional(),
    defaultNotifyTime: z.string().refine(isValidNotifyTime).optional(),
    notificationMethod: z.enum(NOTIFICATION_METHODS).optional(),
    pushPreviewMode: z.enum(PUSH_PREVIEW_MODES).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "empty payload",
  });

export const POST: ApiHandler = async ({ request, locals: { db } }) => {
  const auth = createAuth(db);
  const session = await auth.api.getSession({
    headers: request.headers,
  });
  const userId = session?.user.id;
  if (!userId) httpError(401, "unauthorized request");

  const body = await request.json().catch(() => null);
  const parsed = configSchema.safeParse(body);
  if (!parsed.success) httpError(400, "invalid config");
  if (parsed.data.expectedUserId && parsed.data.expectedUserId !== userId) httpError(409, "session changed");

  const updates: {
    locale?: AppLocale;
    timeZone?: string;
    activeTheme?: Themes;
    defaultNotifyDaysBefore?: number;
    defaultNotifyTime?: string;
    notificationMethod?: NotificationMethod;
    notificationPreferenceReviewed?: boolean;
    pushPreviewMode?: PushPreviewMode;
  } = {};
  if (parsed.data.locale) {
    updates.locale = parsed.data.locale;
  }
  if (parsed.data.timeZone) {
    updates.timeZone = parsed.data.timeZone;
  }
  if (parsed.data.activeTheme) {
    updates.activeTheme = parsed.data.activeTheme;
  }
  if (typeof parsed.data.defaultNotifyDaysBefore === "number") {
    updates.defaultNotifyDaysBefore = parsed.data.defaultNotifyDaysBefore;
  }
  if (parsed.data.defaultNotifyTime) {
    updates.defaultNotifyTime = parsed.data.defaultNotifyTime;
  }
  if (parsed.data.notificationMethod) {
    updates.notificationMethod = parsed.data.notificationMethod;
    updates.notificationPreferenceReviewed = true;
  }
  if (parsed.data.pushPreviewMode) updates.pushPreviewMode = parsed.data.pushPreviewMode;
  if (Object.keys(updates).length === 0) {
    httpError(400, "invalid config");
  }

  await db.update(user).set(updates).where(eq(user.id, userId));

  return Response.json({ ok: true });
};
