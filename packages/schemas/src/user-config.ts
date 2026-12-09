import {
  APP_LOCALES,
  DEFAULT_NOTIFY_TIME,
  DEFAULT_LOCALE,
  DEFAULT_TIME_ZONE,
  NOTIFICATION_METHODS,
  PUSH_PREVIEW_MODES,
  THEMES,
} from "@subtrack/domain/constant";
import { isValidNotifyTime, isValidTimeZone } from "@subtrack/domain/time-zone";
import { z } from "zod/v4";

const locale = z.enum(APP_LOCALES).default(DEFAULT_LOCALE);
const activeTheme = z.enum(THEMES).default("rose");
const defaultNotifyDaysBefore = z.number().int().min(0).max(365).default(3);
const timeZone = z.string().refine(isValidTimeZone).default(DEFAULT_TIME_ZONE);
const defaultNotifyTime = z
  .string()
  .refine(isValidNotifyTime)
  .default(DEFAULT_NOTIFY_TIME);
const notificationMethod = z.enum(NOTIFICATION_METHODS).default("email");

export type ActiveTheme = z.infer<typeof activeTheme>;

export const userConfigSchema = z
  .object({
    locale: locale,
    timeZone: timeZone,
    activeTheme: activeTheme,
    defaultNotifyDaysBefore: defaultNotifyDaysBefore,
    defaultNotifyTime: defaultNotifyTime,
    notificationMethod: notificationMethod,
    notificationPreferenceReviewed: z.boolean().default(false),
    pushPreviewMode: z.enum(PUSH_PREVIEW_MODES).default("summary"),
  })
  .default({
    locale: DEFAULT_LOCALE,
    timeZone: DEFAULT_TIME_ZONE,
    activeTheme: "rose",
    defaultNotifyDaysBefore: 3,
    defaultNotifyTime: DEFAULT_NOTIFY_TIME,
    notificationMethod: "email",
    notificationPreferenceReviewed: false,
    pushPreviewMode: "summary",
  });

export type UserConfigType = z.infer<typeof userConfigSchema>;
