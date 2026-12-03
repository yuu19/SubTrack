import { Hono } from "hono";
import { endpoint, view } from "./transport";
import { createDb } from "./db";
import type { Bindings, Db } from "./request-context";
import { runAuth, pageContext } from "./auth/access";
import { publicRoutes } from "./routes";
import * as layout from "./services/views/layout";
import * as analysis from "./services/views/analysis";
import * as calendar from "./services/views/calendar";
import * as settings from "./services/views/settings";
import * as subscriptions from "./services/views/subscriptions";
import * as adminSecurity from "./services/views/admin-security";
import * as adminUsers from "./services/views/admin-users";

export type Env = { Bindings: Bindings; Variables: { db: () => Db } };
export const createApp = (localDb?: () => Db) =>
  new Hono<Env>({ strict: false })
    .use("*", async (c, next) => {
      c.set("db", localDb ?? (() => createDb(c.env.DB)));
      const origin = c.req.header("origin");
      if (
        origin &&
        !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
        origin !== new URL(c.req.url).origin
      ) {
        return c.text("Cross-origin request denied", 403);
      }
      await next();
    })
    .get("/_subtrack/health", (c) => c.json({ ok: true as const }))
    .get("/_subtrack/context", (c) => view(c, (event) => pageContext(event)))
    .get("/_subtrack/layout", (c) => view(c, layout.load))
    .get("/_subtrack/analysis", (c) => view(c, analysis.load))
    .get("/_subtrack/calendar", (c) => view(c, calendar.load))
    .get("/_subtrack/settings", (c) => view(c, settings.load))
    .get("/_subtrack/subscriptions", (c) => view(c, subscriptions.load))
    .get("/_subtrack/admin-security", (c) =>
      view(c, adminSecurity.load, "/admin/security"),
    )
    .get("/_subtrack/admin-users", (c) =>
      view(c, adminUsers.load, "/admin/users"),
    )
    .post("/_subtrack/subscriptions/create", (c) =>
      view(c, subscriptions.actions.create),
    )
    .post("/_subtrack/subscriptions/update", (c) =>
      view(c, subscriptions.actions.update),
    )
    .post("/_subtrack/subscriptions/cancel", (c) =>
      view(c, subscriptions.actions.cancel),
    )
    .post("/_subtrack/subscriptions/reactivate", (c) =>
      view(c, subscriptions.actions.reactivate),
    )
    .post("/_subtrack/subscriptions/delete", (c) =>
      view(c, subscriptions.actions.delete),
    )
    .get("/api/v1/subscriptions", (c) =>
      view(c, subscriptions.load, "/subscriptions", true),
    )
    .post("/api/v1/subscriptions/create", (c) =>
      view(c, subscriptions.actions.create, "/subscriptions", true),
    )
    .post("/api/v1/subscriptions/update", (c) =>
      view(c, subscriptions.actions.update, "/subscriptions", true),
    )
    .post("/api/v1/subscriptions/cancel", (c) =>
      view(c, subscriptions.actions.cancel, "/subscriptions", true),
    )
    .post("/api/v1/subscriptions/reactivate", (c) =>
      view(c, subscriptions.actions.reactivate, "/subscriptions", true),
    )
    .post("/api/v1/subscriptions/delete", (c) =>
      view(c, subscriptions.actions.delete, "/subscriptions", true),
    )
    .get("/api/v1/calendar", (c) => view(c, calendar.load, "/calendar", true))
    .get("/api/v1/analysis", (c) => view(c, analysis.load, "/analysis", true))
    .on(["GET", "POST"], "/api/auth/*", (c) => endpoint(c, runAuth))
    .route("/", publicRoutes);

export type AppType = ReturnType<typeof createApp>;
export type { ApiHandler, ApiEvent } from "./request-context";
export const app = createApp();
