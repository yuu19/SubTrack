import { equal, ok } from "node:assert/strict";
import { evaluationCases } from "./evaluation-cases";

globalThis.fetch = async (url, request) => {
  equal(url, "https://api.openai.com/v1/responses");
  equal(request?.method, "POST");
  equal(
    new Headers(request?.headers).get("Authorization"),
    "Bearer synthetic-evaluation",
  );
  const { input, instructions, store, text } = JSON.parse(
    String(request?.body),
  );
  equal(store, false);
  equal(text.format.strict, true);

  const testCase = evaluationCases.find(
    ({ asOf, excerpts }) =>
      instructions.startsWith(
        `Reference date in the user's billing time zone: ${asOf}. `,
      ) && input === JSON.stringify(excerpts),
  );
  ok(testCase, "Expected a request for a synthetic evaluation case");
  const contracts = structuredClone(testCase.expected).reverse();
  const mode = process.env.SUBTRACK_EMAIL_EVAL_MOCK;
  const juniper = contracts.find(
    ({ serviceName }) => serviceName === "Juniper Backup",
  );
  if (mode === "receipt-payment" && juniper) {
    juniper.previousPayment = juniper.receiptIssued;
  }
  const team = contracts.find(({ planName }) => planName === "Team");
  if (mode === "wrong-plan" && team) {
    team.planName = "Personal";
  }
  if (mode === "extra-contract" && contracts.length === 3) {
    contracts.push(contracts[0]);
  }

  return Response.json({
    status: "completed",
    output: [
      {
        content: [{ type: "output_text", text: JSON.stringify({ contracts }) }],
      },
    ],
  });
};
