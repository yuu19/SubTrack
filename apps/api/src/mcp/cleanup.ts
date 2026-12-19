import { sql } from "drizzle-orm";
import type { Db } from "../request-context";

const pageSize = 250;
const maxPages = 10;

// Each statement owns its selection. Concurrent runs can safely drain the same backlog.
async function purge(db: Db, name: "mcp_import_batch" | "mcp_import_code_grant") {
  const table = sql.identifier(name);
  const now = sql`cast(unixepoch('subsecond') * 1000 as integer)`;
  let deleted = 0;
  for (let page = 0; page < maxPages; page++) {
    const result = await db.run(sql`
      delete from ${table} where rowid in (
        select rowid from ${table} where expires_at <= ${now}
        order by expires_at limit ${pageSize}
      )`);
    const changes = "meta" in result ? result.meta.changes : result.changes;
    deleted += changes;
    if (changes < pageSize) break;
  }
  const backlog = await db.get<{ remaining: number; oldestMs: number }>(sql`
    select count(*) as remaining, coalesce(${now} - min(expires_at), 0) as oldestMs
    from ${table} where expires_at <= ${now}`);
  return { deleted, ...backlog };
}

export async function runImportCleanup(db: Db) {
  const batches = await purge(db, "mcp_import_batch");
  const codes = await purge(db, "mcp_import_code_grant");
  const summary = { batches, codes, completedAt: Date.now() };
  console.info("[mcp-import-cleanup]", summary);
  return summary;
}
