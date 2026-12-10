import {
  getLocalePrefix,
  localizePathname,
  stripLocalePrefix,
  SUBTRACK_LOCALE_COOKIE,
} from "@subtrack/domain/locale-routing";
import {
  notificationSubscriptionParam,
  parseSubscriptionLinkId,
} from "@subtrack/domain/subscription-deep-link";
import { isPublicDemoPathname } from "@subtrack/domain/public-routes";
import { mcpBrowserRedirect, mcpConfig } from "../mcp/oauth";
import { createAuth } from "./index";
import type { ApiEvent } from "../request-context";
import {
  clearExpiredAdminLock,
  findAdminSignInUser,
  hasValidAdminMfaCookie,
  isAdminLoginLocked,
  localizedAdminSecurityPath,
  recordAdminSignInResult,
  requireAdminExtraAccess,
} from "../services/admin-security";

const protect = ["/me", "/subscriptions"];
const home = (path: string) =>
  localizePathname("/", getLocalePrefix(path) ?? "ja");
const makeAuth = (event: ApiEvent) =>
  createAuth(event.locals.db, {
    requestOrigin: event.url.origin,
    initialLocale: event.cookies.get(SUBTRACK_LOCALE_COOKIE),
    mcp: mcpConfig(event.env, event.url.origin),
  });
const isAdminPath = (path: string) =>
  path === "/admin" || path.startsWith("/admin/");
const isProtected = (path: string) =>
  protect.some((prefix) => path === prefix || path.startsWith(prefix + "/"));

export async function runAuth(event: ApiEvent) {
  const extra = requireAdminExtraAccess(event, event.url.pathname);
  if (extra) return extra;
  const db = event.locals.db;
  const auth = makeAuth(event);
  const pathname = event.url.pathname;
  if (
    pathname === "/api/auth/admin" ||
    pathname.startsWith("/api/auth/admin/")
  ) {
    const session = await auth.api.getSession({
      headers: event.request.headers,
    });
    if (session?.user.role !== "admin")
      return new Response("Forbidden", { status: 403 });
    const admin = await db.query.user.findFirst({
      columns: { twoFactorEnabled: true },
      where: (u, { eq }) => eq(u.id, session.user.id),
    });
    if (!admin?.twoFactorEnabled) {
      return new Response("Admin two-factor setup is required", {
        status: 403,
      });
    }
    if (!(await hasValidAdminMfaCookie(event.cookies, session.user.id))) {
      return new Response("Admin two-factor verification is required", {
        status: 403,
      });
    }
  }
  const signIn =
    pathname === "/api/auth/sign-in/email" && event.request.method === "POST"
      ? await findAdminSignInUser(db, event.request.clone())
      : null;
  if (signIn) {
    await clearExpiredAdminLock(db, signIn);
    if (isAdminLoginLocked(signIn)) {
      return new Response("Admin account is temporarily locked", {
        status: 403,
      });
    }
  }
  const response = await auth.handler(event.request);
  const config = pathname === "/api/auth/callback/google" && mcpConfig(event.env, event.url.origin);
  if (config) return mcpBrowserRedirect(response, config);
  if (signIn) await recordAdminSignInResult(db, signIn, response.ok);
  return response;
}

// The API makes the authorization decision. Web only renders or relays it.
export async function pageContext(event: ApiEvent, path = event.url.pathname) {
  const canonical = stripLocalePrefix(path);
  const extra = requireAdminExtraAccess(event, canonical);
  if (extra) return extra;
  const result = {
    locale: null as string | null,
    theme: null as string | null,
  };
  if (isPublicDemoPathname(canonical)) return result;
  const { response: session, headers } = await makeAuth(event).api.getSession({
    headers: event.request.headers,
    returnHeaders: true,
  });
  event.forwardCookies(headers);
  if (isAdminPath(canonical) && canonical !== "/admin/security") {
    if (session?.user.role !== "admin")
      return Response.redirect(new URL(home(path), event.url), 303);
    const admin = await event.locals.db.query.user.findFirst({
      columns: { twoFactorEnabled: true },
      where: (u, { eq }) => eq(u.id, session.user.id),
    });
    if (!admin?.twoFactorEnabled) {
      return Response.redirect(
        new URL(localizedAdminSecurityPath(path), event.url),
        303,
      );
    }
    if (!(await hasValidAdminMfaCookie(event.cookies, session.user.id))) {
      return Response.redirect(
        new URL(localizedAdminSecurityPath(path, true), event.url),
        303,
      );
    }
  } else if (
    isAdminPath(canonical) &&
    session &&
    session.user.role !== "admin"
  ) {
    return Response.redirect(new URL(home(path), event.url), 303);
  }
  if (!session) {
    if (!isProtected(canonical)) return result;
    const destination = new URL(home(path), event.url);
    const subscription = canonical === "/subscriptions"
      ? parseSubscriptionLinkId(event.url.searchParams.get("subscription"))
      : null;
    if (subscription) {
      destination.searchParams.set(notificationSubscriptionParam, subscription);
    }
    // Construct with the active runtime Response. The local Hono adapter's
    // inherited static redirect can return a native Response from another class.
    return new Response(null, {
      status: 303,
      headers: { location: destination.toString() },
    });
  }
  const record = await event.locals.db.query.user.findFirst({
    columns: { locale: true, activeTheme: true },
    where: (u, { eq }) => eq(u.id, session.user.id),
  });
  return { locale: record?.locale ?? null, theme: record?.activeTheme ?? null };
}
