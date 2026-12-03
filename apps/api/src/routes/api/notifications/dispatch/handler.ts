import type { ApiHandler } from "../../../../request-context";
import {
  dispatchSubscriptionNotifications,
  dispatchTrialEndingEmails,
} from "../../../../services/notifications";
import { httpError } from "../../../../http";

const getAuthToken = (request: Request) => {
  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Bearer ")) return header.slice("Bearer ".length);
  return null;
};

export const POST: ApiHandler = async ({ request, locals: { db } }) => {
  const secret = process.env.PUSH_CRON_SECRET;
  if (!secret) {
    httpError(500, "PUSH_CRON_SECRET is not configured");
  }

  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    console.warn(
      "[notifications] VAPID keys are not configured; push disabled.",
    );
  }

  const token = getAuthToken(request);
  if (token !== secret) {
    httpError(401, "unauthorized request");
  }

  if (!db) {
    httpError(500, "Database not available");
  }

  const [pushResult, trialResult] = await Promise.all([
    dispatchSubscriptionNotifications(db),
    dispatchTrialEndingEmails(db),
  ]);

  return Response.json({ push: pushResult, trial: trialResult });
};
