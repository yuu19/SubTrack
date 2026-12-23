import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";

// Simulate the pinned public client on a dedicated test account. Never navigate
// to the callback or send the test's code, session or access token off-origin.
export function stageClient({ origin, clientId, redirectUri, get, cookie }) {
  const resource = origin + "/api/mcp";
  const js = (body) => ({
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  async function authorize(onCode) {
    const proof = randomBytes(48).toString("base64url");
    const state = randomUUID();
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      resource,
      scope: "mcp:profile mcp:preview mcp:create",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(proof).digest("base64url"),
      state,
      prompt: "consent",
    });
    const auth = await get("/api/auth/oauth2/authorize?" + params, {
      headers: { cookie, accept: "text/html" },
    });
    assert.equal(auth.status, 302);
    const consent = new URL(auth.headers.get("location"), origin);
    assert.ok(consent.origin === origin);
    assert.equal(consent.pathname, "/mcp-connect/consent");
    const grant = await get(
      "/api/auth/oauth2/consent",
      js({ accept: true, oauth_query: consent.search.slice(1) }),
    );
    assert.equal(grant.status, 200);
    const callback = new URL((await grant.json()).url);
    assert.ok(
      callback.origin + callback.pathname === redirectUri &&
        callback.searchParams.get("state") === state,
      "Unexpected staging callback",
    );
    const code = callback.searchParams.get("code");
    assert.ok(code);
    await onCode?.(code);
    const exchange = await get("/api/auth/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        code_verifier: proof,
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
      }),
    });
    assert.equal(exchange.status, 200);
    const token = (await exchange.json()).access_token;
    assert.ok(token);
    return token;
  }
  const invoke = async (accessToken, name, args, expectedStatus = 200) => {
    const response = await get("/api/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer " + accessToken,
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": name,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "staging-fixture",
              version: "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    assert.equal(response.status, expectedStatus);
    if (expectedStatus !== 200) return;
    const body = await response.text();
    const payload = body.startsWith("{")
      ? JSON.parse(body)
      : JSON.parse(
          body
            .split("\n")
            .find((line) => line.startsWith("data: "))
            .slice(6),
        );
    return payload.result?.structuredContent;
  };

  return { authorize, invoke };
}
