import { expect, it } from "vitest";
import { buildSubscriptionEmailExcerpt } from "@subtrack/schemas/subscription-email-excerpt";
import { maxEmailExcerptLength } from "@subtrack/schemas/subscription-email-draft";

it("keeps an ordinary email intact after masking private details", () => {
  expect(
    buildSubscriptionEmailExcerpt(
      "領収書",
      "2026-12-08T00:00:00.000Z",
      "領収書を送付しました。\nuser@example.com\n注文番号: ABC123",
    ),
  ).toEqual({
    text: "Sent at (UTC): 2026-12-08T00:00:00.000Z\n\n領収書\n\n領収書を送付しました。\n[email removed]\n[reference removed]",
    truncated: false,
  });
});

it("prioritizes billing details near the end and keeps the excerpt bounded", () => {
  const { text, truncated } = buildSubscriptionEmailExcerpt(
    "契約のお知らせ",
    null,
    `${"サービスの詳細は案内をご覧ください。".repeat(300)}
次回請求日：2027年1月1日
継続料金は月額1280円です。
請求書番号: SECRET123`,
  );
  expect(text.length).toBeLessThanOrEqual(maxEmailExcerptLength);
  expect(truncated).toBe(true);
  expect(text).toContain("次回請求日：2027年1月1日");
  expect(text).toContain("月額1280円");
  expect(text).toContain("…");
  expect(text).not.toContain("SECRET123");
});
