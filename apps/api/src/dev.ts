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
serve({
  port: Number(process.env.SUBTRACK_API_PORT ?? 8788),
  hostname: "127.0.0.1",
  fetch: (request) => {
    const rawUrl = request.headers.get("x-subtrack-local-origin");
    if (!rawUrl) return api.fetch(request, process.env as unknown as Bindings);
    const origin = new URL(rawUrl);
    if (!["127.0.0.1", "localhost"].includes(origin.hostname))
      return new Response(null, { status: 400 });
    const url = new URL(request.url);
    return api.fetch(
      new Request(new URL(url.pathname + url.search, origin), request),
      process.env as unknown as Bindings,
    );
  },
});
