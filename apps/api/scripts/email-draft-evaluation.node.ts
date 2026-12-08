import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { evaluationCases } from "./fixtures/email-drafts/evaluation-cases";

function evaluate(mode: string) {
  const apiDirectory = new URL("../", import.meta.url);
  return new Promise<{
    status: number | string;
    stdout: string;
    stderr: string;
  }>((resolve) => {
    execFile(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        fileURLToPath(
          new URL("scripts/fixtures/email-drafts/mock-openai.ts", apiDirectory),
        ),
        "scripts/evaluate-email-drafts.ts",
      ],
      {
        cwd: fileURLToPath(apiDirectory),
        env: {
          PATH: process.env.PATH,
          OPENAI_API_KEY: "synthetic-evaluation",
          SUBTRACK_EMAIL_EVAL_MOCK: mode,
        },
        encoding: "utf8",
        timeout: 15_000,
      },
      (error, stdout, stderr) =>
        resolve({
          status: error?.code ?? (error ? error.message : 0),
          stdout,
          stderr,
        }),
    );
  });
}

test("evaluates every case and accepts candidates in reverse order", async () => {
  const result = await evaluate("match");
  equal(result.status, 0, result.stderr);
  deepEqual(
    result.stdout.trim().split("\n"),
    evaluationCases.map(({ name }) => `PASS ${name}`),
  );
});

for (const [mode, detail] of [
  ["receipt-payment", "previousPayment"],
  ["wrong-plan", "planName"],
  ["extra-contract", "異なる3サービスの契約"],
]) {
  test(`reports failure and exits nonzero for ${mode}`, async () => {
    const result = await evaluate(mode);
    equal(result.status, 1, result.stderr);
    match(result.stderr, /^FAIL /);
    ok(result.stderr.includes(detail), result.stderr);
    equal(result.stdout.match(/^PASS /gm)?.length, evaluationCases.length - 1);
  });
}
