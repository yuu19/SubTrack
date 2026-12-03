import type { Context, TypedResponse } from "hono";
import { stringify } from "devalue";
import { requireAdminExtraAccess } from "./services/admin-security";
import { pageContext } from "./auth/access";
import { makeEvent, type ApiEvent, type ApiHandler } from "./request-context";
import type { Env } from "./app";
import { ApiHttpError, ApiRedirect } from "./http";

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
  } catch (error) {
    if (error instanceof ApiRedirect) {
      return ctx.finish(
        new Response(null, {
          status: error.status,
          headers: { location: error.location },
        }),
      );
    }
    if (error instanceof ApiHttpError) {
      return ctx.finish(
        Response.json({ message: error.message }, { status: error.status }),
      );
    }
    throw error;
  }
}

type Serialized<T> = string & { readonly __result?: T };
export type Wire<T> =
  | { kind: "data"; data: Serialized<T> }
  | { kind: "error"; status: number; message: string }
  | { kind: "redirect"; status: number; location: string };

export async function view<T>(
  c: Context<Env>,
  handler: (event: ApiEvent) => Promise<T>,
  expectedPath?: string,
): Promise<Response & TypedResponse<Wire<T>>> {
  const incoming = c.req.raw;
  const originalPath = incoming.headers.get("x-subtrack-web-path");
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
  // RPC handlers receive validated inputs from Hono. Do not re-read the
  // original request body after validation, or pass it into application services.
  const request = new Request(url, {
    method: incoming.method,
    headers: incoming.headers,
  });
  const ctx = makeEvent(request, c.env, c.get("db")(), {});
  const finish = (response: Response) =>
    ctx.finish(response) as Response & TypedResponse<Wire<T>>;
  let result: Wire<T>;
  try {
    if (expectedPath) {
      const authz = await pageContext(ctx.event, expectedPath);
      if (authz instanceof Response) return finish(authz);
    }
    const value = await handler(ctx.event);
    if (value instanceof Response) return finish(value);
    result = { kind: "data", data: stringify(value) as Serialized<T> };
  } catch (error) {
    if (error instanceof ApiHttpError && error.status < 500) {
      result = { kind: "error", status: error.status, message: error.message };
    } else if (error instanceof ApiRedirect) {
      result = {
        kind: "redirect",
        status: error.status,
        location: error.location,
      };
    } else {
      throw error;
    }
  }
  return finish(c.json(result));
}
