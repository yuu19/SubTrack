import { readFile } from "node:fs/promises";
import { subscriptionWriteSchema } from "@subtrack/schemas/subscription-command";
import { user } from "../db/schema";
import { createTestDb } from "../services/test-db";
import { createSubscription } from "../services/views/subscriptions";

export const previewUserId = "mcp-preview-user";

export async function createPreviewFixture() {
  const fixture = await createTestDb();
  try {
    const migration = await readFile(
      new URL(
        "../../migrations/0030_subscription_create_idempotency.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const trigger = migration
      .split("--> statement-breakpoint")
      .map((sql) => sql.trim())
      .find((sql) => sql.startsWith("CREATE TRIGGER "));
    if (!trigger)
      throw new Error(
        "Subscription creation trigger missing from migration 0030",
      );

    fixture.sqlite.exec(trigger);
    await fixture.db.insert(user).values({
      id: previewUserId,
      name: "MCP Preview",
      email: "mcp-preview@example.test",
    });
    await createSubscription(
      fixture.db,
      previewUserId,
      subscriptionWriteSchema.parse({
        serviceName: "Example Video",
        planName: "Standard",
        amount: 1200,
        currency: "JPY",
        cycle: "monthly",
        billingDay: 25,
        firstScheduledBillingDate: "2026-12-25",
      }),
    );
    return fixture;
  } catch (error) {
    fixture.sqlite.close();
    throw error;
  }
}
