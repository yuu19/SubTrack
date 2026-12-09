import type { ApiEvent, ApiHandler } from "../../../request-context";
import { createAuth } from "../../../auth/index";
import { pushSubscriptionTable } from "../../../db/schema";
import { httpError } from "../../../http";
import { isSupportedPushEndpoint } from "../../../services/push-endpoint";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";

const table = pushSubscriptionTable;
const token = z.string().regex(/^[a-zA-Z0-9_-]+={0,2}$/);
const payloadSchema = z.object({
  endpoint: z.string().refine(isSupportedPushEndpoint),
  expirationTime: z.number().int().positive().max(8_640_000_000_000_000).nullish(),
  keys: z.object({
    p256dh: token.min(87).max(89),
    auth: token.min(22).max(24),
  }),
});
const endpointValue = z.string().min(1).max(2048);
const response = (data: unknown) => Response.json(data, { headers: { "cache-control": "private, no-store" } });

async function requestData(event: ApiEvent) {
  const { request, locals, url } = event;
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    httpError(415, "invalid content type");
  }
  // The Web Worker forwards the original origin. Mobile native APIs use different routes.
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) httpError(403, "invalid origin");
  const session = await createAuth(locals.db, { requestOrigin: url.origin }).api.getSession({ headers: request.headers });
  if (!session?.user.id) httpError(401, "unauthorized request");
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) httpError(400, "invalid payload");
  const data = body as Record<string, unknown>;
  if (data.expectedUserId !== undefined && data.expectedUserId !== session.user.id) httpError(409, "session changed");
  return { db: locals.db, userId: session.user.id, body: data };
}

export const POST: ApiHandler = async (event) => {
  const { db, userId, body } = await requestData(event);
  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) httpError(400, "invalid subscription payload");
  const { endpoint, expirationTime, keys } = parsed.data;
  if (expirationTime != null && expirationTime <= Date.now()) httpError(410, "subscription expired");
  const userAgent = event.request.headers.get("user-agent")?.slice(0, 400) ?? null;
  const [saved] = await db.all<{ id: number }>(sql`
    INSERT INTO push_subscription (user_id, endpoint, p256dh, auth, expiration_time, user_agent)
    VALUES (${userId}, ${endpoint}, ${keys.p256dh}, ${keys.auth}, ${expirationTime ?? null}, ${userAgent})
    ON CONFLICT (endpoint) DO UPDATE SET
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      expiration_time = excluded.expiration_time,
      user_agent = excluded.user_agent,
      updated_at = ${Date.now()}
    WHERE push_subscription.user_id = excluded.user_id
    RETURNING id
  `);
  if (!saved) httpError(409, "renew this browser subscription");
  return response({ ok: true, deviceId: saved.id });
};

export const STATUS: ApiHandler = async (event) => {
  const { db, userId, body } = await requestData(event);
  const parsed = z.object({
    endpoint: endpointValue.nullish(),
    keys: z.object({ p256dh: token.max(89), auth: token.max(24) }).nullish(),
  }).safeParse(body);
  if (!parsed.success) httpError(400, "invalid subscription payload");
  const { endpoint, keys } = parsed.data;
  const devices = await db.all<{
    id: number; endpoint: string; userAgent: string | null;
    p256dh: string; auth: string; createdAt: number;
  }>(sql`
    SELECT id, endpoint, user_agent AS userAgent, p256dh, auth, created_at AS createdAt
    FROM push_subscription
    WHERE user_id = ${userId} AND (expiration_time IS NULL OR expiration_time > ${Date.now()})
    ORDER BY created_at DESC, id DESC
  `);
  const current = devices.find((device) => device.endpoint === endpoint && isSupportedPushEndpoint(device.endpoint));
  const matched = Boolean(current && keys && current.p256dh === keys.p256dh && current.auth === keys.auth);
  // No raw endpoint, keys, or browser fingerprint in the response.
  return response({
    currentDeviceId: matched ? current!.id : null,
    devices: devices.filter((device) => isSupportedPushEndpoint(device.endpoint)).map((device) => ({
      id: device.id,
      platform: /iPhone|iPad|iPod|Macintosh.*Mobile/.test(device.userAgent ?? "") ? "apple" :
        /Android/.test(device.userAgent ?? "") ? "android" : "other",
      registeredAt: new Date(device.createdAt).toISOString(),
    })),
  });
};

export const DELETE: ApiHandler = async (event) => {
  const { db, userId, body } = await requestData(event);
  const parsed = z.union([
    z.object({ endpoint: endpointValue }),
    z.object({ deviceId: z.number().int().positive() }),
  ]).safeParse(body);
  if (!parsed.success) httpError(400, "invalid subscription payload");
  const candidate = parsed.data;
  await db.delete(table).where(and(eq(table.userId, userId), "deviceId" in candidate ? eq(table.id, candidate.deviceId) : eq(table.endpoint, candidate.endpoint)));
  return response({ ok: true });
};
