import { MAINTENANCE_RESPONSE_HEADER } from "@subtrack/schemas/maintenance";
import * as Sentry from "@sentry/cloudflare";

const requestIdHeader = "x-subtrack-request-id";
const uuidV4 =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const requestIds = new WeakMap<Request, string>();
const reportedRequests = new WeakSet<Request>();

export function apiRequestId(request: Request) {
  let id = requestIds.get(request);
  if (!id) {
    const incoming = request.headers.get(requestIdHeader);
    id = incoming && uuidV4.test(incoming) ? incoming : crypto.randomUUID();
    requestIds.set(request, id);
  }
  return id;
}

export function tagApiRequest(request: Request) {
  Sentry.setTag("subtrack.worker", "api");
  Sentry.setTag("subtrack.request_id", apiRequestId(request));
}

export function captureApiError(
  error: unknown,
  request?: Request,
  status?: number,
) {
  if (!Sentry.isEnabled()) return;
  if (request) {
    if (reportedRequests.has(request)) return;
    reportedRequests.add(request);
  }
  Sentry.withScope((scope) => {
    scope.setTag("subtrack.worker", "api");
    if (status !== undefined) scope.setTag("http.status_code", status);
    if (request) {
      scope.setTag("subtrack.request_id", apiRequestId(request));
    }
    Sentry.captureException(error);
  });
}

export function captureApiFailureResponse(
  response: Response,
  request: Request,
) {
  if (response.status >= 500 && response.headers.get(MAINTENANCE_RESPONSE_HEADER) !== 'true') {
    captureApiError(
      new Error(`API returned HTTP ${response.status}`),
      request,
      response.status,
    );
  }
}

function removeRequestDetails(event: Sentry.Event) {
  delete event.request;
  delete event.user;
  delete event.extra;
  delete event.breadcrumbs;
  const trace = event.contexts?.trace;
  event.contexts = trace
    ? {
        trace: {
          trace_id: trace.trace_id,
          span_id: trace.span_id,
          parent_span_id: trace.parent_span_id,
          op: trace.op,
          status: trace.status,
          origin: trace.origin,
        },
      }
    : undefined;
}

export function apiSentryOptions(env: {
  SENTRY_DSN?: string;
}): Sentry.CloudflareOptions {
  return {
    dsn: env.SENTRY_DSN,
    sendDefaultPii: false,
    enableLogs: false,
    tracesSampleRate: 0.1,
    beforeBreadcrumb: () => null,
    // Requests can contain credentials, signed webhooks and billing details.
    // Keep stack frames and trace IDs, not the request, values or breadcrumbs.
    beforeSend(event) {
      removeRequestDetails(event);
      delete event.message;
      if (event.transaction) event.transaction = "SubTrack API";
      for (const value of event.exception?.values ?? []) {
        value.value = "Unexpected API error";
        for (const frame of value.stacktrace?.frames ?? []) {
          delete frame.vars;
          delete frame.pre_context;
          delete frame.context_line;
          delete frame.post_context;
        }
      }
      return event;
    },
    beforeSendTransaction(event) {
      removeRequestDetails(event);
      event.transaction = "SubTrack API";
      event.spans = event.spans?.map((span) => ({
        trace_id: span.trace_id,
        span_id: span.span_id,
        parent_span_id: span.parent_span_id,
        op: span.op,
        origin: span.origin,
        status: span.status,
        start_timestamp: span.start_timestamp,
        timestamp: span.timestamp,
        data: {},
      }));
      return event;
    },
  };
}
