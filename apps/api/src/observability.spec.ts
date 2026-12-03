import { beforeEach, expect, it, vi } from "vitest";
import {
  apiRequestId,
  apiSentryOptions,
  captureApiError,
  captureApiFailureResponse,
} from "./observability";

const sentry = vi.hoisted(() => ({
  setTag: vi.fn(),
  captureException: vi.fn(),
  isEnabled: vi.fn(() => true),
}));

vi.mock("@sentry/cloudflare", () => ({
  ...sentry,
  withScope: (fn: (scope: { setTag: typeof sentry.setTag }) => void) =>
    fn(sentry),
}));

beforeEach(() => vi.clearAllMocks());

it("keeps the Web-generated request ID and rejects unsuitable correlation labels", () => {
  const id = "9c73ff52-fac9-4d85-a273-35071052ab20";
  const accepted = new Request("https://example.test/api/v1", {
    headers: { "x-subtrack-request-id": id },
  });
  expect(apiRequestId(accepted)).toBe(id);

  const invalid = new Request("https://example.test/api/v1", {
    headers: { "x-subtrack-request-id": "private-fixture" },
  });
  expect(apiRequestId(invalid)).toMatch(/^[a-f0-9-]{36}$/);
  expect(apiRequestId(invalid)).toBe(apiRequestId(invalid));
});

it("does not report expected HTTP failures and reports each 5xx only once", () => {
  const request = new Request("https://example.test/api/v1");
  captureApiFailureResponse(new Response(null, { status: 401 }), request);
  expect(sentry.captureException).not.toHaveBeenCalled();

  captureApiError(new Error("Synthetic API error"), request);
  captureApiFailureResponse(new Response(null, { status: 500 }), request);
  expect(sentry.captureException).toHaveBeenCalledTimes(1);
  expect(sentry.setTag).toHaveBeenCalledWith(
    "subtrack.request_id",
    apiRequestId(request),
  );
});

it("strips secrets and user data from captured events while retaining error frames and trace IDs", async () => {
  const options = apiSentryOptions({});
  expect(options.sendDefaultPii).toBe(false);
  expect(options.enableLogs).toBe(false);
  const sanitized = await options.beforeSend?.(
    {
      request: {
        url: "https://example.test/api/reset?token=private-fixture",
        headers: { cookie: "private-fixture" },
      },
      user: { email: "private-fixture@example.test" },
      extra: { invoice: "private-fixture" },
      breadcrumbs: [{ message: "private-fixture" }],
      exception: {
        values: [
          {
            type: "Error",
            value: "private-fixture",
            stacktrace: {
              frames: [
                {
                  function: "handleError",
                  vars: { sample: "private-fixture" },
                },
              ],
            },
          },
        ],
      },
      contexts: {
        trace: {
          trace_id: "test-trace",
          span_id: "test-span",
          data: { token: "private-fixture" },
        },
      },
    },
    {},
  );
  expect(JSON.stringify(sanitized)).not.toContain("private-fixture");
  expect(sanitized?.contexts?.trace?.trace_id).toBe("test-trace");
  expect(
    sanitized?.exception?.values?.[0]?.stacktrace?.frames?.[0]?.function,
  ).toBe("handleError");
});

it("keeps trace relationships without reporting signed URLs or headers on spans", async () => {
  const options = apiSentryOptions({});
  const result = await options.beforeSendTransaction?.(
    {
      type: "transaction",
      transaction: "POST /api/auth/callback/private-fixture",
      spans: [
        {
          trace_id: "test-trace",
          span_id: "test-span",
          parent_span_id: "parent-span",
          op: "http.server",
          start_timestamp: 1,
          timestamp: 2,
          description: "https://example.test?signature=private-fixture",
          data: { "http.request.header.stripe_signature": "private-fixture" },
        },
      ],
    },
    {},
  );
  expect(JSON.stringify(result)).not.toContain("private-fixture");
  expect(result?.spans?.[0]).toMatchObject({
    trace_id: "test-trace",
    span_id: "test-span",
    parent_span_id: "parent-span",
    data: {},
  });
});
