import { maxEmailExcerptLength } from "./subscription-email-draft";

const windowLength = 600;
const overlapLength = 160;
const maxWindows = 6;
const headingLength = 300;
const omission = "\n\n[…]\n\n";
const contractTerms =
  /請求|領収|毎月|毎年|月額|年額|継続|更新|適用|解約|終了|値上げ|料金|billing|invoice|receipt|subscription|renewal|renews|effective|monthly|yearly|annual|recurring|cancel(?:led|ed|lation)?|expires/gi;
const prices =
  /(?:[¥￥$€£]|\b(?:JPY|USD|EUR|GBP)\s*)\s*\d|\d\s*(?:円|\bJPY\b|\bUSD\b|\bEUR\b|\bGBP\b)/gi;

function redactExcerpt(text: string) {
  // Match a whole link or address before matching anything inside it.
  // The lookbehind prevents retrying from every character of a long local part.
  return text
    .replace(
      /((?:https?:\/\/|(?<![\w@])www\.)[^\s<>"']+)|(?<![\w.!#$%&'*+/=?^`{|}~-])[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi,
      (_match, link) => (link ? "[link removed]" : "[email removed]"),
    )
    .replace(
      /^[ \t\u3000]*(?:order (?:number|no\.?|id)|invoice (?:number|no\.?|id)|注文番号|請求書番号)\s*[:：#]?[^\r\n]*/gim,
      "[reference removed]",
    );
}

function selectBillingWindows(body: string) {
  const windows = [];
  for (let start = 0; start < body.length; ) {
    const window = body.slice(start, start + windowLength);
    const newline = window.lastIndexOf("\n");
    const fits = start + window.length === body.length;
    const endsAtLine = !fits && newline >= windowLength - overlapLength;
    const length = endsAtLine ? newline + 1 : window.length;
    const end = start + length;
    const excerpt = window.slice(0, length);
    const terms = Math.min(
      Array.from(excerpt.matchAll(contractTerms)).length,
      6,
    );
    const amounts = Math.min(Array.from(excerpt.matchAll(prices)).length, 3);
    windows.push({ start, end, score: terms + amounts * 3 });
    start = endsAtLine || fits ? end : end - overlapLength;
  }

  // Keep the introduction, then choose billing evidence in the original order.
  const rest = windows
    .slice(1)
    .sort((a, b) => b.score - a.score || b.start - a.start);
  const selected = [
    ...windows.slice(0, 1),
    ...rest.slice(0, maxWindows - 1),
  ].sort((a, b) => a.start - b.start);
  let text = "";
  let previousEnd = 0;
  for (const { start, end } of selected) {
    if (start > previousEnd) text += omission;
    text += body.slice(Math.max(start, previousEnd), end);
    previousEnd = end;
  }
  if (previousEnd < body.length) text += omission;
  return text.trim();
}

export function buildSubscriptionEmailExcerpt(
  subject: string | undefined,
  sentAt: string | null,
  body: string,
) {
  const heading = redactExcerpt(
    [sentAt && `Sent at (UTC): ${sentAt}`, subject]
      .filter(Boolean)
      .join("\n\n"),
  ).trim();
  const maskedBody = redactExcerpt(body).trim();
  const fullText = [heading, maskedBody].filter(Boolean).join("\n\n");
  if (fullText.length <= maxEmailExcerptLength) {
    return { text: fullText, truncated: false };
  }

  const excerptHeading =
    heading.length > headingLength
      ? `${heading.slice(0, headingLength)}[…]`
      : heading;
  // The heading, selected windows, and any omission markers fit the request limit.
  const text = [excerptHeading, selectBillingWindows(maskedBody)]
    .filter(Boolean)
    .join("\n\n");
  return { text, truncated: true };
}
