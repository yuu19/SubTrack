import { parse, serialize, type SerializeOptions } from "cookie";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { createDb } from "./db";
import type * as schema from "./db/schema";

export type Db =
  | ReturnType<typeof createDb>
  | BetterSQLite3Database<typeof schema>;
export type Bindings = {
  DB: D1Database;
  BUCKET: R2Bucket;
  kv: KVNamespace;
  OPENAI_API_KEY?: string;
  AI_IMAGE_ENABLED?: string;
  AI_EMAIL_ENABLED?: string;
  AI_IMAGE_DAILY_LIMIT?: string;
  AI_IMAGE_MONTHLY_LIMIT?: string;
  CRON_ENABLED?: string;
  SENTRY_DSN?: string;
  MCP_STAGING_MODE?: string;
  MCP_STAGING_TEST_EMAIL?: string;
  MCP_ENABLED?: string;
  MCP_WRITE_ENABLED?: string;
  MCP_PUBLIC_MODE?: string;
  MCP_IMPORT_CLEANUP_ENABLED?: string;
  MCP_ORIGIN?: string;
  MCP_CLIENT_ID?: string;
  MCP_REDIRECT_URI?: string;
};

export type RequestCookies = {
  get(name: string): string | undefined;
  getAll(): { name: string; value: string }[];
  set(
    name: string,
    value: string,
    options: SerializeOptions & { path: string },
  ): void;
  delete(name: string, options: SerializeOptions & { path: string }): void;
  serialize(name: string, value: string, options?: SerializeOptions): string;
};

export type ApiEvent = {
  request: Request;
  url: URL;
  params: Record<string, string>;
  locals: { db: Db; bucket: R2Bucket };
  cookies: RequestCookies;
  env: Bindings;
  forwardCookies(headers: Headers): void;
};

export type ApiHandler = (event: ApiEvent) => Response | Promise<Response>;

export function makeEvent(
  request: Request,
  env: Bindings,
  db: Db,
  params: Record<string, string>,
) {
  const url = new URL(request.url);
  const jar = new Map(
    Object.entries(parse(request.headers.get("cookie") ?? "")).filter(
      (item): item is [string, string] => item[1] !== undefined,
    ),
  );
  const pending: string[] = [];
  const cookies: RequestCookies = {
    get: (name) => jar.get(name),
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set(name, value, options) {
      jar.set(name, value);
      pending.push(
        serialize(name, value, {
          httpOnly: true,
          secure: url.protocol === "https:",
          sameSite: "lax",
          ...options,
        }),
      );
    },
    delete(name, options) {
      jar.delete(name);
      pending.push(
        serialize(name, "", {
          httpOnly: true,
          secure: url.protocol === "https:",
          sameSite: "lax",
          ...options,
          maxAge: 0,
        }),
      );
    },
    serialize(name, value, options) {
      return serialize(name, value, options);
    },
  };
  const event: ApiEvent = {
    request,
    url,
    params,
    locals: { db, bucket: env.BUCKET },
    cookies,
    env,
    forwardCookies(headers) {
      pending.push(...headers.getSetCookie());
    },
  };
  return {
    event,
    finish(response: Response) {
      if (!pending.length) return response;
      const headers = new Headers(response.headers);
      for (const value of pending) headers.append("set-cookie", value);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  };
}
