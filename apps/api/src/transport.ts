import type { Context, TypedResponse } from "hono";
import { isActionFailure, isHttpError, isRedirect } from "@sveltejs/kit";
import { stringify } from "devalue";
import { requireAdminExtraAccess } from "./services/admin-security";
import { pageContext } from "./auth/access";
import { createAuth } from "./auth";
import { makeEvent, type ApiEvent, type ApiHandler } from "./request-context";
import type { Env } from "./app";

export async function endpoint(
  c: Context<Env>,
  handler: ApiHandler,
  params?: (c: Context<Env>) => Record<string, string>,
) {
  const ctx = makeEvent(
    c.req.raw,
    c.env,
    c.get("db")(),
    params?.(c) ?? c.req.param(),
  );
  try {
    const extra = requireAdminExtraAccess(ctx.event, ctx.event.url.pathname);
    return ctx.finish(extra ?? (await handler(ctx.event)));
  } catch (err) {
    if (isRedirect(err))
      return ctx.finish(
        new Response(null, {
          status: err.status,
          headers: { location: err.location },
        }),
      );
    if (isHttpError(err))
      return ctx.finish(Response.json(err.body, { status: err.status }));
    throw err;
  }
}

type Serialized<T> = string & { readonly __result?: T };
export type Wire<T> =
  | { kind: "data"; data: Serialized<T> }
  | { kind: "failure"; status: number; data: Serialized<T> }
  | { kind: "error"; status: number; message: string }
  | { kind: "redirect"; status: number; location: string };

const encode = <T>(value: T) => stringify(value) as Serialized<T>;

export async function view<T>(
  c: Context<Env>,
  handler: (event: ApiEvent) => Promise<T>,
  expectedPath?: string,
  publicView = false,
): Promise<Response & TypedResponse<Wire<T>>> {
  const incoming = c.req.raw;
  const originalPath = publicView
    ? expectedPath
    : incoming.headers.get("x-subtrack-web-path");
  if (!originalPath?.startsWith("/") || originalPath.startsWith("//")) {
    return c.json({
      kind: "error",
      status: 400,
      message: "Invalid application path",
    } satisfies Wire<never>);
  }
  const internal = new URL(incoming.url);
  const url = new URL(originalPath, internal);
  if (url.origin !== internal.origin || url.hash) {
    return c.json({
      kind: "error",
      status: 400,
      message: "Invalid application path",
    } satisfies Wire<never>);
  }
  const request = new Request(url, incoming);
  const ctx = makeEvent(request, c.env, c.get("db")(), {});
  let result: Wire<T>;
  const finish = (response: Response) =>
    ctx.finish(response) as Response & TypedResponse<Wire<T>>;
  try {
    if (publicView) {
      const auth = createAuth(ctx.event.locals.db, {
        requestOrigin: ctx.event.url.origin,
      });
      const session = await auth.api.getSession({
        headers: ctx.event.request.headers,
      });
      if (!session)
        return finish(
          Response.json({ message: "Unauthorized" }, { status: 401 }),
        );
    } else if (expectedPath) {
      const authz = await pageContext(ctx.event, expectedPath);
      if (authz instanceof Response) return finish(authz);
    }
    const data = await handler(ctx.event);
    if (data instanceof Response) return finish(data);
    result = isActionFailure(data)
      ? { kind: "failure", status: data.status, data: encode(data.data as T) }
      : { kind: "data", data: encode(data) };
  } catch (err) {
    if (isHttpError(err))
      result = { kind: "error", status: err.status, message: err.body.message };
    else if (isRedirect(err))
      result = { kind: "redirect", status: err.status, location: err.location };
    else throw err;
  }
  return finish(c.json(result));
}
