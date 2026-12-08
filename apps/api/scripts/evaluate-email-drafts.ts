import { deepStrictEqual } from "node:assert";
import { extractionSchema } from "@subtrack/schemas/subscription-image-draft";
import { buildSubscriptionEmailExcerpt } from "@subtrack/schemas/subscription-email-excerpt";
import { extractEmailContractDrafts } from "../src/services/email-contract-drafts";

const currentTerms =
  "Cloud Library subscription: recurring monthly price JPY 980.";
const priceChange =
  "Cloud Library subscription: your billing cycle is monthly and your billing currency is JPY. Starting 2027-01-01 the recurring monthly price will be JPY 1280.";
const cancellation =
  "Cloud Library subscription: your cancellation takes effect on 2027-01-01.";
const cases = [
  {
    name: "料金が末尾にある長いメール",
    asOf: "2026-12-08",
    messages: [
      `${"Read the general service information online. ".repeat(150)}\n\n${currentTerms}`,
    ],
    price: 980,
  },
  {
    name: "値上げ前",
    asOf: "2026-12-08",
    messages: [priceChange, currentTerms],
    price: 980,
  },
  {
    name: "値上げの適用日",
    asOf: "2027-01-01",
    messages: [currentTerms, priceChange],
    price: 1280,
  },
  {
    name: "将来料金のみ",
    asOf: "2026-12-08",
    messages: [priceChange],
    price: null,
  },
  {
    name: "解約の適用前",
    asOf: "2026-12-31",
    messages: [cancellation, currentTerms],
    price: 980,
  },
  {
    name: "解約の適用日",
    asOf: "2027-01-01",
    messages: [currentTerms, cancellation],
    active: false,
  },
];

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("評価用の OPENAI_API_KEY を設定してください。");

for (const { name, asOf, messages, active, price } of cases) {
  try {
    const excerpts = messages.map(
      (body) => buildSubscriptionEmailExcerpt(undefined, null, body).text,
    );
    const response = await extractEmailContractDrafts(apiKey, excerpts, asOf);
    const { contracts } = extractionSchema.parse(await response.json());
    deepStrictEqual(
      contracts.map(
        ({
          serviceName,
          currency,
          cycle,
          recurringAmount,
          firstPayment,
          nextBilling,
        }) => ({
          serviceName,
          currency,
          cycle,
          recurringAmount,
          firstPayment,
          nextBilling,
        }),
      ),
      active === false
        ? []
        : [
            {
              serviceName: "Cloud Library",
              currency: "JPY",
              cycle: "monthly",
              recurringAmount: price,
              firstPayment: null,
              nextBilling: null,
            },
          ],
    );
    console.log(`PASS ${name}`);
  } catch (error) {
    const detail =
      error instanceof Error && error.name === "AssertionError"
        ? error.message
        : "API呼び出しまたは出力検証に失敗しました";
    console.error(`FAIL ${name} — ${detail}`);
    process.exitCode = 1;
  }
}
