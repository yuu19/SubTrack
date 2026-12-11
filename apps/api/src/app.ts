import { parse } from "cookie";
import { normalizeLocalizedPathname } from "@subtrack/domain/public-routes";
import { getLocalePrefix, selectPreferredLocale, SUBTRACK_LOCALE_COOKIE } from "@subtrack/domain/locale-routing";
import { isBackgroundEndpoint, maintenanceResponseDetails, readMaintenance } from "@subtrack/schemas/maintenance";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { zValidator } from "@hono/zod-validator";
import {
  subscriptionIdCommandSchema,
  subscriptionUpdateCommandSchema,
  subscriptionWriteSchema,
} from "@subtrack/schemas/subscription-command";
import { endpoint, view } from "./transport";
import { createDb } from "./db";
import type { ApiEvent, Bindings, Db } from "./request-context";
import { createAuth } from "./auth";
import { runAuth, pageContext } from "./auth/access";
import { publicRoutes } from "./routes";
import { nativeRoutes } from "./routes/v1";
import { ApiHttpError } from "./http";
import * as layout from "./services/views/layout";
import * as analysis from "./services/views/analysis";
import * as calendar from "./services/views/calendar";
import * as settings from "./services/views/settings";
import * as subscriptions from "./services/views/subscriptions";
import * as adminSecurity from "./services/views/admin-security";
import * as adminUsers from "./services/views/admin-users";

import { isMcpMetadata, mcpBrowserRedirect, mcpConfig, mcpPath, availableMcpScopes } from "./mcp/oauth";
import { browserImport } from "./mcp/import";
import { disconnectMcp, getMcpConnection, handleMcp, noStore } from "./mcp/worker";

export type Env = { Bindings: Bindings; Variables: { db: () => Db } };

const isNativePath = (path: string) =>
  path === "/api/v1" || path.startsWith("/api/v1/");
const getUserId = async (event: ApiEvent) => {
  const session = await createAuth(event.locals.db, {
    requestOrigin: event.url.origin,
  }).api.getSession({
    headers: event.request.headers,
  });
  return session?.user.id;
};

function subscriptionCommand(
  c: Context<Env>,
  run: (event: ApiEvent, userId: string) => Promise<unknown>,
) {
  return view(c, async (event) => {
    const userId = await getUserId(event);
    if (!userId)
      return {
        ok: false as const,
        errorCode: "loginRequired" as const,
        status: 401 as const,
      };
    try {
      await run(event, userId);
      return {
        ok: true as const,
        subscriptions: await subscriptions.listSubscriptions(
          event.locals.db,
          userId,
        ),
      };
    } catch (error) {
      if (error instanceof subscriptions.SubscriptionCommandError) {
        return {
          ok: false as const,
          errorCode: error.code,
          status: error.status,
        };
      }
      throw error;
    }
  });
}

export const createApp = (
  localDb?: () => Db,
  reportError?: (error: unknown, request: Request) => void,
) =>
  new Hono<Env>({ strict: false })
    .onError((error, c) => {
      const status =
        error instanceof ApiHttpError || error instanceof HTTPException
          ? (error.status as ContentfulStatusCode)
          : 500;
      if (status >= 500) reportError?.(error, c.req.raw);
      if (isNativePath(c.req.path)) {
        c.header("cache-control", "no-store");
        return c.json(
          {
            error: {
              code: status >= 500 ? "internal_error" : "invalid_request",
              message:
                status >= 500
                  ? "An unexpected error occurred"
                  : "The request could not be processed",
            },
          },
          status,
        );
      }
      if (status < 500) return c.json({ message: error.message }, status);
      console.error("[api] unexpected request failure");
      return c.json({ message: "Internal Server Error" }, status);
    })
    .notFound((c) =>
      isNativePath(c.req.path)
        ? c.json(
            { error: { code: "not_found", message: "Resource not found" } },
            404,
            { "cache-control": "no-store" },
          )
        : c.text("404 Not Found", 404),
    )
    .use("*", async (c, next) => {
      c.set("db", localDb ?? (() => createDb(c.env.DB)));
      const path = normalizeLocalizedPathname(c.req.path);
      if (path !== "/_subtrack/maintenance" && path !== "/_subtrack/health") {
        const config = await readMaintenance(c.env?.kv, Boolean(localDb));
        const blocked = isBackgroundEndpoint(c.req.method, path)
          ? config.pauseBackground
          : config.mode !== "off";
        if (blocked) {
          const locale = getLocalePrefix(c.req.path) ?? selectPreferredLocale({
            cookieLocale: parse(c.req.header("cookie") ?? "")[SUBTRACK_LOCALE_COOKIE],
            acceptLanguage: c.req.header("accept-language") ?? null,
          });
          const { message, resumeAt, headers } = maintenanceResponseDetails(config, locale);
          return isNativePath(path)
            ? c.json({ error: { code: "maintenance", message, resumeAt } }, 503, headers)
            : c.json({ code: "maintenance", message, resumeAt }, 503, headers);
        }
      }
      const origin = c.req.header("origin");
      if (
        origin &&
        !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
        origin !== new URL(c.req.url).origin
      ) {
        if (isNativePath(c.req.path)) {
          return c.json(
            {
              error: {
                code: "forbidden_origin",
                message: "Cross-origin request denied",
              },
            },
            403,
            { "cache-control": "no-store" },
          );
        }
        return c.text("Cross-origin request denied", 403);
      }
      await next();
    })
    .get("/_subtrack/health", (c) => c.json({ ok: true as const }))
    .get("/_subtrack/maintenance", async (c) =>
      c.json(await readMaintenance(c.env?.kv, Boolean(localDb)), 200, { "Cache-Control": "no-store" })
    )
    .get("/_subtrack/context", (c) => view(c, (event) => pageContext(event)))
    .get("/_subtrack/layout", (c) => view(c, layout.load))
    .get("/_subtrack/analysis", (c) => view(c, analysis.load))
    .get("/_subtrack/calendar", (c) => view(c, calendar.load))
    .get("/_subtrack/settings", (c) => view(c, settings.load))
    .get("/_subtrack/subscriptions", (c) =>
      view(c, async (event) =>
        subscriptions.getSubscriptionPageData(
          event.locals.db,
          await getUserId(event),
          event.env,
        ),
      ),
    )
    .get("/_subtrack/admin-security", (c) =>
      view(c, adminSecurity.load, "/admin/security"),
    )
    .get("/_subtrack/admin-users", (c) =>
      view(c, adminUsers.load, "/admin/users"),
    )
    .post(
      "/_subtrack/subscriptions/create",
      zValidator("json", subscriptionWriteSchema),
      (c) =>
        subscriptionCommand(c, (event, userId) =>
          subscriptions.createSubscription(
            event.locals.db,
            userId,
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/_subtrack/subscriptions/update",
      zValidator("json", subscriptionUpdateCommandSchema),
      (c) =>
        subscriptionCommand(c, (event, userId) => {
          const { id, subscription } = c.req.valid("json");
          return subscriptions.updateSubscription(
            event.locals.db,
            userId,
            id,
            subscription,
            event.locals.bucket,
          );
        }),
    )
    .post(
      "/_subtrack/subscriptions/cancel",
      zValidator("json", subscriptionIdCommandSchema),
      (c) =>
        subscriptionCommand(c, (event, userId) =>
          subscriptions.cancelSubscription(
            event.locals.db,
            userId,
            c.req.valid("json").id,
          ),
        ),
    )
    .post(
      "/_subtrack/subscriptions/reactivate",
      zValidator("json", subscriptionIdCommandSchema),
      (c) =>
        subscriptionCommand(c, (event, userId) =>
          subscriptions.reactivateSubscription(
            event.locals.db,
            userId,
            c.req.valid("json").id,
          ),
        ),
    )
    .post(
      "/_subtrack/subscriptions/delete",
      zValidator("json", subscriptionIdCommandSchema),
      (c) =>
        subscriptionCommand(c, (event, userId) =>
          subscriptions.deleteSubscription(
            event.locals.db,
            userId,
            c.req.valid("json").id,
            event.locals.bucket,
          ),
        ),
    )
    .all("*", async (c, next) => {
      const path = c.req.path;
      const metadata = isMcpMetadata(path);
      const importPrefix = mcpPath + "/import/";
      const isEndpoint = path === mcpPath || path === mcpPath + "/disconnect" || path === mcpPath + "/connection" || path.startsWith(importPrefix);
      const oauth = path.startsWith("/api/auth/oauth2/");
      if (!metadata && !isEndpoint && !oauth) return next();

      const config = mcpConfig(c.env, new URL(c.req.url).origin);
      if (!config) return noStore(new Response(null, { status: 404 }));
      if (oauth && ![
        "/api/auth/oauth2/authorize",
        "/api/auth/oauth2/consent",
        "/api/auth/oauth2/token",
        "/api/auth/oauth2/revoke",
      ].includes(path)) return noStore(new Response(null, { status: 404 }));
      try {
        if (path === mcpPath) return noStore(await handleMcp(c.req.raw, c.get("db")(), config));
        if (path === mcpPath + "/connection") {
          if (c.req.method !== "GET") return noStore(new Response(null, { status: 405 }));
          return noStore(await getMcpConnection(c.req.raw, c.get("db")(), config));
        }
        if (path === mcpPath + "/disconnect") {
          if (c.req.method !== "POST") return noStore(new Response(null, { status: 405 }));
          return noStore(await disconnectMcp(c.req.raw, c.get("db")(), config));
        }
        if (path.startsWith(importPrefix)) return noStore(await browserImport(c.req.raw, c.get("db")(), config, path.slice(importPrefix.length)));
        const req = c.req.raw;
        if (path === "/api/auth/oauth2/authorize" && c.req.method === "GET") {
          const params = new URL(req.url).searchParams;
          const requested = params.get("scope")?.trim().split(/\s+/);
          if (params.getAll("scope").length !== 1 || !requested?.every((scope) => availableMcpScopes(config).some((available) => available === scope)) ||
              params.getAll("client_id").length !== 1 ||
              params.get("client_id") !== config.clientId ||
              params.getAll("redirect_uri").length !== 1 ||
              params.get("redirect_uri") !== config.redirectUri ||
              params.getAll("resource").length !== 1 ||
              params.get("resource") !== config.resource ||
              params.getAll("code_challenge_method").length !== 1 ||
              params.get("code_challenge_method") !== "S256") {
            return noStore(c.json({ error: "invalid_request" }, 400));
          }
        }
        const response = await endpoint(c, runAuth);
        return noStore(path === "/api/auth/oauth2/authorize" && c.req.method === "GET"
          ? await mcpBrowserRedirect(response, config)
          : response);
      } catch {
        // Do not include OAuth parameters, credentials, or candidate contents in telemetry.
        return noStore(c.json({ error: "service_unavailable" }, 503));
      }
    })
    .on(["GET", "POST"], "/api/auth/*", (c) => endpoint(c, runAuth))
    .route("/api/v1", nativeRoutes)
    .route("/", publicRoutes);

export type AppType = ReturnType<typeof createApp>;
export type { ApiHandler, ApiEvent } from "./request-context";
export type { Wire } from "./transport";
export const app = createApp();
