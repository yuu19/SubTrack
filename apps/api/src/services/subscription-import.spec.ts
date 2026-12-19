import { user } from "../db/schema";
import { createTestDb } from "./test-db";
import { listSubscriptions } from "./views/subscriptions";
import { describe, expect, it } from "vitest";
import { buildSubscriptionImportTemplateCsv } from "./subscription-export";
import {
  getValidSubscriptionImportRows,
  importSubscriptionsFromCsv,
  parseSubscriptionImportCsv,
} from "./subscription-import";

describe("subscription CSV import", () => {
  it("uses the shared billing rules for active rows and preserves cancellations", async () => {
    const { db, sqlite } = await createTestDb();
    try {
      await db
        .insert(user)
        .values({ id: "csv", name: "CSV", email: "csv@example.test" });
      const csv = [
        buildSubscriptionImportTemplateCsv().trimEnd(),
        "Active,Video,Card,quarterly,12.50,USD,,2027-02-28,last_day,,,active,,",
        "Old,Video,Card,yearly,1200,JPY,2025-01-01,2026-01-01,fixed_day,1,0,canceled,2026-01-02,web",
      ].join("\r\n");
      expect(
        await importSubscriptionsFromCsv({
          db,
          userId: "csv",
          csv,
          defaultNotifyDaysBefore: 7,
        }),
      ).toMatchObject({
        imported: 2,
        createdCategories: 1,
        createdPaymentMethods: 1,
      });
      const rows = await listSubscriptions(db, "csv");
      const active = rows.find((row) => row.serviceName === "Active");
      expect(active).toMatchObject({
        categoryId: expect.any(Number),
        paymentMethodId: expect.any(Number),
        status: "active",
        billingIntervalMonths: 3,
        billingDay: null,
        amount: 12.5,
        notifyDaysBefore: 7,
        firstPaymentDate: null,
        priceEditedByUser: true,
      });
      expect(rows.find((row) => row.serviceName === "Old")).toMatchObject({
        categoryId: active?.categoryId,
        paymentMethodId: active?.paymentMethodId,
        status: "canceled",
        billingIntervalMonths: 12,
        billingDay: 1,
        notifyDaysBefore: 0,
        canceledAt: new Date("2026-01-02"),
        cancellationMethod: "web",
      });
    } finally {
      sqlite.close();
    }
  });

  it("finishes a Premium-authorized file if the entitlement expires during import", async () => {
    const { db, sqlite } = await createTestDb();
    try {
      await db
        .insert(user)
        .values({ id: "csv", name: "CSV", email: "csv@example.test" });
      sqlite.exec(`insert into user_entitlement (id, user_id, key, source, granted_at)
        values ('premium', 'csv', 'premium_lifetime', 'test', 1);
        create trigger expire_after_fifth after insert on tracked_subscription
        when new.service_name = 'Example 5' begin
          update user_entitlement set revoked_at = 2 where id = 'premium';
        end`);
      const csv = [
        buildSubscriptionImportTemplateCsv().trimEnd(),
        ...Array.from(
          { length: 6 },
          (_, i) =>
            `Example ${i + 1},,,monthly,9,USD,,2027-01-01,fixed_day,1,0,active,,`,
        ),
      ].join("\r\n");
      const result = await importSubscriptionsFromCsv({
        db,
        userId: "csv",
        csv,
        defaultNotifyDaysBefore: 3,
      });
      expect(result.imported).toBe(6);
      expect(await listSubscriptions(db, "csv")).toHaveLength(6);
      expect(
        sqlite.prepare("select revoked_at from user_entitlement").pluck().get(),
      ).toBe(2);
    } finally {
      sqlite.close();
    }
  });

  it("builds a header-only import template", () => {
    expect(buildSubscriptionImportTemplateCsv()).toBe(
      [
        "service_name",
        "category",
        "payment_method",
        "billing_cycle",
        "amount",
        "currency",
        "first_payment_date",
        "first_scheduled_billing_date",
        "billing_day_rule",
        "billing_day",
        "notify_days_before",
        "status",
        "canceled_at",
        "cancellation_method",
      ].join(",") + "\r\n",
    );
  });

  it("parses valid active and canceled rows", () => {
    const csv = [
      buildSubscriptionImportTemplateCsv().trimEnd(),
      "Netflix,動画,クレジットカード,monthly,1490,JPY,,2026-07-01,fixed_day,1,3,active,,",
      "Old service,動画,クレジットカード,yearly,12000,JPY,2025-01-01,2025-01-01,last_day,,7,canceled,2026-01-02,web",
    ].join("\r\n");

    const preview = parseSubscriptionImportCsv(csv);
    const rows = getValidSubscriptionImportRows(preview);

    expect(preview.errors).toEqual([]);
    expect(preview.summary).toMatchObject({
      totalRows: 2,
      validRows: 2,
      errorRows: 0,
      activeRows: 1,
      canceledRows: 1,
    });
    expect(rows?.[0]).toMatchObject({
      serviceName: "Netflix",
      cycle: "monthly",
      amount: 1490,
      currency: "JPY",
      notifyDaysBefore: 3,
      status: "active",
    });
    expect(rows?.[1]).toMatchObject({
      serviceName: "Old service",
      status: "canceled",
      cancellationMethod: "web",
    });
  });

  it("rejects the whole import when a row has validation errors", () => {
    const csv = [
      buildSubscriptionImportTemplateCsv().trimEnd(),
      "Netflix,動画,クレジットカード,monthly,1490,JPY,,2026-07-01,fixed_day,1,3,active,,",
      "Broken,動画,クレジットカード,weekly,abc,JPY,not-a-date,,,999,active,,",
    ].join("\r\n");

    const preview = parseSubscriptionImportCsv(csv);

    expect(preview.summary.validRows).toBe(1);
    expect(preview.summary.errorRows).toBe(1);
    expect(getValidSubscriptionImportRows(preview)).toBeNull();
    expect(preview.rows[1].errors.length).toBeGreaterThan(0);
  });

  it("requires the SubTrack CSV header order", () => {
    const preview = parseSubscriptionImportCsv(
      "service_name,amount\nNetflix,1490",
    );

    expect(preview.errors.length).toBeGreaterThan(0);
    expect(preview.rows).toEqual([]);
    expect(getValidSubscriptionImportRows(preview)).toBeNull();
  });
});
