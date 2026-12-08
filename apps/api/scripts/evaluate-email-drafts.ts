import { deepStrictEqual } from "node:assert";
import {
  extractionSchema,
  imageDraftSchema,
  type ImageDraft,
} from "@subtrack/schemas/subscription-image-draft";
import { extractEmailContractDrafts } from "../src/services/email-contract-drafts";
import { evaluationCases } from "./fixtures/email-drafts/evaluation-cases";

function sortedContracts(contracts: ImageDraft[]) {
  return contracts
    .map((contract) => imageDraftSchema.parse(contract))
    .sort((first, second) => {
      const left = JSON.stringify(first);
      const right = JSON.stringify(second);
      return left < right ? -1 : left > right ? 1 : 0;
    });
}

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("評価用の OPENAI_API_KEY を設定してください。");

for (const { name, asOf, excerpts, expected } of evaluationCases) {
  try {
    const response = await extractEmailContractDrafts(apiKey, excerpts, asOf);
    const { contracts } = extractionSchema.parse(await response.json());
    deepStrictEqual(sortedContracts(contracts), sortedContracts(expected));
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
