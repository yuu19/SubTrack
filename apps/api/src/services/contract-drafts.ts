import { z } from "zod";
import { extractionSchema } from "@subtrack/schemas/subscription-image-draft";
import { httpError } from "../http";

const format = z.toJSONSchema(extractionSchema, { unrepresentable: "any" });
delete format.$schema;

type DraftRequest = {
  model: string;
  instructions: string;
  input:
    | string
    | {
        role: "user";
        content: { type: "input_image"; detail: "auto"; image_url: string }[];
      }[];
  reasoning?: { effort: "none" };
};

export async function extractContractDrafts(
  apiKey: string | undefined,
  options: DraftRequest,
) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      ...options,
      store: false,
      max_output_tokens: 3500,
      text: {
        format: {
          type: "json_schema",
          name: "contracts",
          strict: true,
          schema: format,
        },
      },
    }),
  });
  if (!response.ok) httpError(502);
  const result = (await response.json()) as {
    status: string;
    output?: { content?: { type: string; text?: string }[] }[];
  };
  const output = result.output
    ?.flatMap((item) => item.content ?? [])
    .find((item) => item.type === "output_text");
  if (result.status !== "completed" || !output?.text) httpError(502);
  try {
    return Response.json(extractionSchema.parse(JSON.parse(output.text)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    httpError(502);
  }
}
