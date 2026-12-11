import { readFile } from "node:fs/promises";
import { createTestDb } from "../src/services/test-db";

const { sqlite } = await createTestDb();
try {
  const rows = sqlite.prepare(`
    SELECT sql FROM sqlite_schema
    WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
    ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name
  `).all() as { sql: string }[];
  const sql = rows.map((row) => row.sql + ";");
  for (const filename of ["0030_subscription_create_idempotency.sql", "0033_readonly_mcp_oauth.sql"]) {
    const migration = await readFile(new URL("../migrations/" + filename, import.meta.url), "utf8");
    const triggers = migration.split("--> statement-breakpoint")
      .map((part) => part.trim()).filter((part) => part.startsWith("CREATE TRIGGER"));
    if (triggers.length !== 1) throw new Error("Expected one trigger in " + filename);
    sql.push(triggers[0]);
  }
  const write = await readFile(new URL("../migrations/0034_mcp_subscription_import.sql", import.meta.url), "utf8");
  sql.push(...write.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean));
  sql.push("CREATE TABLE __subtrack_mcp_stage (version INTEGER PRIMARY KEY CHECK (version = 1));");
  sql.push("INSERT INTO __subtrack_mcp_stage VALUES (1);");
  process.stdout.write(sql.join("\n-- subtrack-stage-statement\n") + "\n");
} finally {
  sqlite.close();
}
