import { maxEmailExcerptLength } from "./subscription-email-draft";

const windowLength = 520;
const contextLength = 80;
const maxWindows = 6;
const contractTerms =
  /請求|領収|毎月|毎年|月額|年額|継続|更新|適用|解約|終了|値上げ|料金|billing|invoice|receipt|subscription|renewal|renews|effective|monthly|yearly|annual|recurring|cancel(?:led|ed|lation)?|expires/gi;
const prices =
  /(?:[¥￥$€£]|\b(?:JPY|USD|EUR|GBP)\s*)\s*\d|\d\s*(?:円|\bJPY\b|\bUSD\b|\bEUR\b|\bGBP\b)/gi;

function redactExcerpt(text: string) {
  return text
    .replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, "[link removed]")
    .replace(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi, "[email removed]")
    .replace(
      /^(?:\s*)(?:order (?:number|no\.?|id)|invoice (?:number|no\.?|id)|注文番号|請求書番号)\s*[:：#]?[^\r\n]*/gim,
      "[reference removed]",
    );
}

export function buildSubscriptionEmailExcerpt(
  subject: string | undefined,
  sentAt: string | null,
  body: string,
) {
  const heading = [sentAt && `Sent at (UTC): ${sentAt}`, subject]
    .filter(Boolean)
    .join("\n\n");
  const fullText = [heading, body].filter(Boolean).join("\n\n");
  if (fullText.length <= maxEmailExcerptLength) {
    const text = redactExcerpt(fullText).trim();
    return {
      text: text.slice(0, maxEmailExcerptLength),
      truncated: text.length > maxEmailExcerptLength,
    };
  }

  const windows = [];
  for (let start = 0; start < body.length; start += windowLength) {
    const excerpt = body.slice(start, start + windowLength);
    const context = body.slice(
      Math.max(0, start - contextLength),
      start + windowLength + contextLength,
    );
    const terms = Math.min(
      Array.from(context.matchAll(contractTerms)).length,
      6,
    );
    const amounts = Math.min(Array.from(context.matchAll(prices)).length, 3);
    windows.push({ start, excerpt, score: terms + amounts * 3 });
  }

  // Preserve the introduction and give higher priority to windows with billing evidence.
  const rest = windows.slice(1);
  rest.sort((a, b) => b.score - a.score || b.start - a.start);
  const selected = [
    ...windows.slice(0, 1),
    ...rest.slice(0, maxWindows - 1),
  ].sort((a, b) => a.start - b.start);
  let abbreviated = "";
  let previousEnd = 0;
  for (const { start, excerpt } of selected) {
    if (start > previousEnd) abbreviated += "\n\n[…]\n\n";
    abbreviated += excerpt;
    previousEnd = start + excerpt.length;
  }
  if (previousEnd < body.length) abbreviated += "\n\n[…]";
  const text = redactExcerpt(
    [heading.slice(0, windowLength), abbreviated].filter(Boolean).join("\n\n"),
  ).trim();
  return { text: text.slice(0, maxEmailExcerptLength), truncated: true };
}
