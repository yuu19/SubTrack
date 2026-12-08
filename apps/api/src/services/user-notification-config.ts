import { resolveTimeZone } from "@subtrack/domain/time-zone";
import type { Db } from "../request-context";

export async function resolveUserNotificationConfig(db: Db, userId?: string) {
  const user = userId
    ? await db.query.user.findFirst({
        where: (user, { eq }) => eq(user.id, userId),
        columns: { defaultNotifyDaysBefore: true, timeZone: true },
      })
    : undefined;
  return {
    defaultNotifyDaysBefore: user?.defaultNotifyDaysBefore ?? 3,
    timeZone: resolveTimeZone(user?.timeZone),
  };
}
