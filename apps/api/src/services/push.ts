import webPush from "web-push";

export type StoredPushSubscription = {
  endpoint: string;
  p256dh: string;
  auth: string;
  expirationTime?: Date | number | null;
};

type VapidDetails = {
  subject: string;
  publicKey: string;
  privateKey: string;
};

const getVapidDetails = (): VapidDetails => {
  const publicKey = process.env.VAPID_PUBLIC_KEY ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY ?? "";
  const subject = process.env.VAPID_SUBJECT ?? "mailto:no-reply@example.com";

  if (!publicKey || !privateKey) {
    throw new Error("VAPID keys are not configured");
  }

  return { subject, publicKey, privateKey };
};

export const getVapidPublicKey = () => process.env.VAPID_PUBLIC_KEY ?? "";

export const sendWebPush = async (
  subscription: StoredPushSubscription,
  payload: object,
  options: { ttlSeconds?: number; signal?: AbortSignal } = {},
) => {
  const vapidDetails = getVapidDetails();
  const expirationTime =
    subscription.expirationTime instanceof Date
      ? subscription.expirationTime.getTime()
      : (subscription.expirationTime ?? null);
  const details = webPush.generateRequestDetails(
    {
      endpoint: subscription.endpoint,
      expirationTime,
      keys: {
        p256dh: subscription.p256dh,
        auth: subscription.auth,
      },
    },
    JSON.stringify(payload),
    {
      TTL: options.ttlSeconds ?? 60 * 60 * 24,
      vapidDetails,
    },
  );

  const response = await fetch(details.endpoint, {
    method: details.method,
    // Workerd supports "manual", not "error". The caller rejects non-2xx.
    redirect: "manual",
    ...(options.signal ? { signal: options.signal } : {}),
    headers: details.headers,
    body:
      details.body instanceof Uint8Array
        ? Uint8Array.from(details.body)
        : details.body,
  });

  return response;
};
