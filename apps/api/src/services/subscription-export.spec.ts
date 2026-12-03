import { describe, expect, it } from "vitest";
import {
  SUBSCRIPTION_EXPORT_HEADERS,
  buildSubscriptionExportCsv,
  buildSubscriptionExportFilename,
} from "./subscription-export";

describe("subscription export", () => {
  it("builds CSV with the expected headers and rows", () => {
    const csv = buildSubscriptionExportCsv([
      {
        serviceName: "Netflix",
        categoryName: "動画",
        paymentMethodName: "クレジットカード",
        cycle: "monthly",
        amount: 1490,
        currency: "JPY",
        firstPaymentDate: null,
        firstScheduledBillingDate: "2026-04-01",
        billingDay: 31,
        notifyDaysBefore: 3,
        status: "active",
        canceledAt: null,
        cancellationMethod: "web",
      },
    ]);

    expect(csv).toBe(
      `${SUBSCRIPTION_EXPORT_HEADERS.join(",")}\r\nNetflix,動画,クレジットカード,monthly,1490,JPY,,2026-04-01,fixed_day,31,3,active,,web`,
    );
  });

  it("escapes commas, quotes, and newlines in CSV values", () => {
    const csv = buildSubscriptionExportCsv([
      {
        serviceName: 'Plan "A", Plus',
        categoryName: "Work, Tools",
        paymentMethodName: 'Card "A"',
        cycle: "yearly",
        amount: 12000,
        currency: "USD",
        firstPaymentDate: "2026-01-15",
        firstScheduledBillingDate: "2027-01-15",
        billingDay: null,
        notifyDaysBefore: 14,
        status: "canceled",
        canceledAt: new Date("2026-06-01T00:00:00.000Z"),
        cancellationMethod: "email",
      },
    ]);

    expect(csv).toContain('"Plan ""A"", Plus"');
    expect(csv).toContain('"Work, Tools"');
    expect(csv).toContain('"Card ""A"""');
    expect(csv).toContain("2026-06-01T00:00:00.000Z");
  });

  it("builds a deterministic export filename", () => {
    expect(
      buildSubscriptionExportFilename(new Date("2026-03-24T12:00:00.000Z")),
    ).toBe("subtrack-subscriptions-2026-03-24.csv");
  });
});
