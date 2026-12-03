import { MAINTENANCE_KEY } from "@subtrack/schemas/maintenance";
import { serve } from "@hono/node-server";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./db/schema";
import { createApp } from "./app";
import type { Bindings, Db } from "./request-context";

// Local only: Playwright provisions its own SQLite file using the API schema.
let database: Db | undefined;
const api = createApp(
  () =>
    (database ??= drizzle(new Database(process.env.E2E_DB_PATH ?? "local.db"), {
      schema,
    })),
);
// Local-only E2E exercises the exact same parser/policy without persistent KV or remote access.
const localBindings = { ...process.env } as unknown as Bindings;
if (process.env.SUBTRACK_MAINTENANCE_E2E === "true") {
  localBindings.kv = {
    get: async (key: string) => key === MAINTENANCE_KEY
      ? JSON.stringify({ mode: "app", pauseBackground: true })
      : null
  } as KVNamespace;
}
serve({
  port: Number(process.env.SUBTRACK_API_PORT ?? 8788),
  hostname: "127.0.0.1",
  fetch: (request) => {
    const rawUrl = request.headers.get("x-subtrack-local-origin");
    if (!rawUrl) return api.fetch(request, localBindings);
    const origin = new URL(rawUrl);
    if (!["127.0.0.1", "localhost"].includes(origin.hostname))
      return new Response(null, { status: 400 });
    const url = new URL(request.url);
    return api.fetch(
      new Request(new URL(url.pathname + url.search, origin), request),
      localBindings,
    );
  },
});
