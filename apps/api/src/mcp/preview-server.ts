import { serve } from "@hono/node-server";
import { createPreviewFixture, previewUserId } from "./preview-fixture";
import { createSubscriptionMcp } from "./subscriptions";

const hostname = "127.0.0.1";
const port = 8789;
const endpoint = new URL(`http://${hostname}:${port}/mcp`);
const fixture = await createPreviewFixture();
const mcp = createSubscriptionMcp(fixture.db, previewUserId);

serve(
  {
    hostname,
    port,
    fetch(request) {
      const url = new URL(request.url);
      const origin = request.headers.get("origin");
      if (
        url.origin !== endpoint.origin ||
        (origin && origin !== endpoint.origin)
      ) {
        return new Response(null, { status: 403 });
      }
      if (url.pathname !== endpoint.pathname)
        return new Response(null, { status: 404 });
      return mcp.fetch(request);
    },
  },
  () => console.log(`SubTrack MCP preview is listening on ${endpoint.href}`),
);
