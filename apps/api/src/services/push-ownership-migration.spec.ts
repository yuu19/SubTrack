import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { expect, it } from "vitest";

it("preserves the latest same-owner device, revokes ambiguous endpoints, and keeps existing choices", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE user (id text PRIMARY KEY, notification_method text);
      CREATE TABLE push_subscription (
        id integer PRIMARY KEY, user_id text, endpoint text, updated_at integer
      );
      CREATE INDEX push_subscription_endpoint_idx ON push_subscription (endpoint);
      INSERT INTO user VALUES ('a', 'email'), ('b', 'both');
      INSERT INTO push_subscription VALUES
        (1, 'a', 'same-owner', 100),
        (2, 'a', 'same-owner', 500),
        (3, 'a', 'same-owner', 500),
        (4, 'a', 'ambiguous', 500),
        (5, 'b', 'ambiguous', 600),
        (6, 'a', 'unchanged-a', 100),
        (7, 'b', 'unchanged-b', 200);
    `);
    db.exec(readFileSync(new URL("../../migrations/0031_push_endpoint_ownership.sql", import.meta.url), "utf8"));
    expect(db.prepare("SELECT id FROM push_subscription ORDER BY id").pluck().all()).toEqual([3, 6, 7]);
    expect(() => db.exec("INSERT INTO push_subscription VALUES (8, 'b', 'same-owner', 700)")).toThrow(/UNIQUE/);
    expect(db.prepare("SELECT * FROM user ORDER BY id").all()).toEqual([
      { id: "a", notification_method: "email", notification_preference_reviewed: 1, push_preview_mode: "summary" },
      { id: "b", notification_method: "both", notification_preference_reviewed: 1, push_preview_mode: "summary" },
    ]);
    db.exec("INSERT INTO user(id, notification_method) VALUES ('new', 'email')");
    expect(db.prepare("SELECT notification_preference_reviewed FROM user WHERE id = 'new'").pluck().get()).toBe(0);
  } finally {
    db.close();
  }
});
