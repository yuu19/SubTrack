import type { ImageDraft } from "@subtrack/schemas/subscription-image-draft";

export type ExpectedContract = Pick<
  ImageDraft,
  | "serviceName"
  | "currency"
  | "cycle"
  | "recurringAmount"
  | "currentCharge"
  | "firstPayment"
  | "nextBilling"
  | "receiptIssued"
>;

export const emailDraftFixtures: {
  file: string;
  name: string;
  asOf: string;
  excerpt: string;
  expected: ExpectedContract[];
}[] = [
  {
    file: "harbor-annual.eml",
    name: "日本語の年額更新通知",
    asOf: "2026-12-09",
    excerpt: [
      "Sent at (UTC): 2026-12-09T00:30:00.000Z",
      "",
      "Harbor Notes 年額プラン更新のお知らせ",
      "",
      "Harbor Notesをご利用いただきありがとうございます。",
      "",
      "ご契約サービス：Harbor Notes",
      "請求周期：年額",
      "継続料金：年額5,900円（JPY）",
      "次回請求日：2027年12月9日",
      "",
      "お問い合わせ先：[email removed]",
    ].join("\n"),
    expected: [
      {
        serviceName: "Harbor Notes",
        currency: "JPY",
        cycle: "yearly",
        recurringAmount: 5900,
        currentCharge: null,
        firstPayment: null,
        nextBilling: "2027-12-09",
        receiptIssued: null,
      },
    ],
  },
  {
    file: "cedar-intro-html.eml",
    name: "英語のHTML領収書と初月割引",
    asOf: "2026-12-09",
    excerpt: [
      "Sent at (UTC): 2026-12-09T11:15:00.000Z",
      "",
      "Cedar Studio first month receipt",
      "",
      "Service: Cedar Studio",
      "Billing cycle: monthly",
      "Paid today: USD 1.00 (first-month promotional charge)",
      "Standard recurring price: USD 12.00 per month",
      "Next billing date: 2027-01-09",
      "Manage billing: account settings",
    ].join("\n"),
    expected: [
      {
        serviceName: "Cedar Studio",
        currency: "USD",
        cycle: "monthly",
        recurringAmount: 12,
        currentCharge: 1,
        firstPayment: null,
        nextBilling: "2027-01-09",
        receiptIssued: null,
      },
    ],
  },
  {
    file: "pine-one-time.eml",
    name: "単発購入は契約候補から除外",
    asOf: "2026-12-09",
    excerpt: [
      "Sent at (UTC): 2026-12-09T13:00:00.000Z",
      "",
      "Your Pine Market purchase receipt",
      "",
      "Thank you for buying the Pine Market photo pack.",
      "Purchase total: USD 24.00",
      "This is a one-time purchase. There is no subscription or automatic renewal.",
      "Receipt issued: 2026-12-09.",
    ].join("\n"),
    expected: [],
  },
  {
    file: "starboard-ambiguous.eml",
    name: "通貨と請求日が書かれていない月額通知",
    asOf: "2026-12-09",
    excerpt: [
      "Sent at (UTC): 2026-12-09T15:20:00.000Z",
      "",
      "Starboard Sync billing notice",
      "",
      "Service: Starboard Sync",
      "Your subscription renews monthly.",
      "Recurring price: $8.50 per month.",
      "Manage your plan from your account.",
    ].join("\n"),
    expected: [
      {
        serviceName: "Starboard Sync",
        currency: null,
        cycle: "monthly",
        recurringAmount: 8.5,
        currentCharge: null,
        firstPayment: null,
        nextBilling: null,
        receiptIssued: null,
      },
    ],
  },
  {
    file: "juniper-receipt.eml",
    name: "領収書の発行日から支払日を補わない",
    asOf: "2026-12-09",
    excerpt: [
      "Sent at (UTC): 2026-12-08T23:40:00.000Z",
      "",
      "Juniper Backup 月額料金の領収書",
      "",
      "サービス名：Juniper Backup",
      "通常料金：月額880円（JPY）",
      "今回のお支払い：880円（JPY）",
      "領収書の発行日：2026年12月8日",
      "",
      "[reference removed]",
    ].join("\n"),
    expected: [
      {
        serviceName: "Juniper Backup",
        currency: "JPY",
        cycle: "monthly",
        recurringAmount: 880,
        currentCharge: 880,
        firstPayment: null,
        nextBilling: null,
        receiptIssued: "2026-12-08",
      },
    ],
  },
];
