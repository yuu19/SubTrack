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

it("masks complete URLs, addresses and references before choosing ranges", () => {
  const cases = [
    {
      prefix: "更新のお知らせ ",
      privateValue: "https://example.com/path?token=URLSECRET",
      mask: "[link removed]",
      secret: "URLSECRET",
    },
    {
      prefix: "更新のお知らせ ",
      privateValue: "privateholder@foo.www.example.com",
      mask: "[email removed]",
      secret: "privateholder",
    },
    {
      prefix: "\n注文番号: ",
      privateValue: "ORDERSECRET",
      mask: "[reference removed]",
      secret: "ORDERSECRET",
    },
  ];

  for (const { prefix, privateValue, mask, secret } of cases) {
    const body = `${"a".repeat(510 - prefix.length)}${prefix}${privateValue}\n継続料金は月額1280円です。\n${"案内".repeat(2600)}`;
    const { text, truncated } = buildSubscriptionEmailExcerpt(
      undefined,
      null,
      body,
    );
    expect(truncated).toBe(true);
    expect(text).toContain(mask);
    expect(text).not.toContain(secret);
    expect(text).toContain("月額1280円");
  }
});

it("keeps a single long line's billing date and amount across overlapping ranges", () => {
  const body = `${"a".repeat(594)}次回請求日：2027年1月1日、継続料金は月額1280円です。${"案内".repeat(2600)}`;
  const { text, truncated } = buildSubscriptionEmailExcerpt(
    undefined,
    null,
    body,
  );
  expect(truncated).toBe(true);
  expect(text.length).toBeLessThanOrEqual(maxEmailExcerptLength);
  expect(text).toContain(
    "次回請求日：2027年1月1日、継続料金は月額1280円です。",
  );
});

it("does not expose a URL suffix when a later billing range is selected", () => {
  const body = `${"a".repeat(3100)}
https://example.com/?token=${"x".repeat(120)}URLSUFFIX${"x".repeat(130)}
継続料金は月額1280円です。
${"案内".repeat(1250)}`;
  const { text, truncated } = buildSubscriptionEmailExcerpt(
    undefined,
    null,
    body,
  );
  expect(truncated).toBe(true);
  expect(text).toContain("月額1280円");
  expect(text).not.toContain("URLSUFFIX");
});
