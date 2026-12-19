import { getLocalDateString } from "@subtrack/domain/time-zone";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { mcpConnectionSchema } from "@subtrack/schemas/mcp-connection";
import { z } from "zod";
import { createAuth } from "../auth";
import { oauthAccessToken, oauthClient, oauthConsent, session, trackedSubscriptionTable, user } from "../db/schema";
import type { Db } from "../request-context";
import { resolveUserNotificationConfig } from "../services/user-notification-config";
import { evaluateCandidates, previewInput, toolResult } from "./candidates";
import { createImport, createImportInput, prepareImport } from "./import";
import { allowsMcpAccount, availableMcpScopes, createScope, digestMcpToken, mcpPath, mcpScopes, previewScope, profileScope, protectedMetadata, type McpConfig } from "./oauth";

export const noStore = (response: Response) => {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("referrer-policy", "no-referrer");
  return new Response(response.body, { status: response.status, headers });
};

function unauthorized(config: McpConfig, invalid: boolean) {
  const metadata = config.origin + protectedMetadata + mcpPath;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "OAuth authorization required" } },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer resource_metadata="${metadata}", scope="${mcpScopes.join(" ")}"${invalid ? ', error="invalid_token"' : ""}`,
        "Cache-Control": "no-store",
      },
    },
  );
}

const profileOutput = z.strictObject({
  id: z.string().min(1).regex(/\S/).describe(
    "Opaque SubTrack account ID that remains unchanged across reconnections and display changes.",
  ),
  name: z.string().optional().describe("Display name of the connected account."),
  email: z.string().optional().describe("Email for display, not used as the account ID."),
});

function stringsFromStorage(value: string | null) {
  try {
    return value === null ? [] : z.array(z.string()).parse(JSON.parse(value));
  } catch {
    return [];
  }
}

// A stored opaque credential is verified against the pinned issuer's own D1
// rows on every request. Live consent and session checks make revocation immediate.
export async function handleMcp(request: Request, db: Db, config: McpConfig) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{24,128})$/i)?.[1];
  if (!token) return unauthorized(config, Boolean(authorization));
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

  const [record] = await db.select()
    .from(oauthAccessToken)
    .innerJoin(user, eq(user.id, oauthAccessToken.userId))
    .innerJoin(session, and(eq(session.id, oauthAccessToken.sessionId), eq(session.userId, user.id)))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .innerJoin(oauthConsent, and(eq(oauthConsent.userId, user.id), eq(oauthConsent.clientId, oauthClient.clientId)))
    .where(and(
      eq(oauthAccessToken.token, await digestMcpToken(token, "access_token")),
      eq(oauthClient.clientId, config.clientId),
      eq(oauthClient.disabled, false),
      gt(oauthAccessToken.expiresAt, new Date()),
      gt(session.expiresAt, new Date()),
      isNull(session.impersonatedBy),
      isNull(oauthAccessToken.revoked),
    ))
    .limit(1);
  const access = record?.oauth_access_token;
  const principal = record?.user;
  const consent = record?.oauth_consent;
  if (!access || !principal || !consent || principal.banned || access.confirmation)
    return unauthorized(config, true);
  if (!allowsMcpAccount(config, principal)) return unauthorized(config, true);
  const resources = stringsFromStorage(access.resources);
  if (resources.length !== 1 || resources[0] !== config.resource ||
      !stringsFromStorage(consent.resources).includes(config.resource)) return unauthorized(config, true);
  const scopes = stringsFromStorage(access.scopes);
  const grants = stringsFromStorage(consent.scopes);
  const can = (scope: string) => scopes.includes(scope) && grants.includes(scope);
  if (!availableMcpScopes(config).some(can)) {
    return Response.json({ error: "insufficient_scope" }, {
      status: 403,
      headers: { "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${mcpScopes.join(" ")}"` },
    });
  }
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: config.writeEnabled ? (config.publicMode ? "SubTrack" : "SubTrack staging") : "SubTrack read-only", version: config.writeEnabled ? "0.3.0" : "0.2.0" });
    if (can(profileScope)) server.registerTool("get_profile", {
      title: "Check the connected SubTrack account",
      description: "Return the authenticated SubTrack account with a stable opaque ID and display details.",
      inputSchema: z.strictObject({}),
      outputSchema: profileOutput,
      annotations,
      _meta: {
        "openai/profile": true,
        securitySchemes: [{ type: "oauth2", scopes: [profileScope] }],
      },
    }, async () => toolResult({ id: principal.id, name: principal.name, email: principal.email }));
    if (can(previewScope)) server.registerTool("preview_subscriptions", {
      title: "Review subscription candidates",
      description: "Check structured candidate fields and possible duplicates in the connected user's own SubTrack account. Ask before sending fields; never send email text. This tool cannot save subscriptions.",
      inputSchema: previewInput,
      annotations,
      _meta: { securitySchemes: [{ type: "oauth2", scopes: [previewScope] }] },
    }, async ({ subscriptions }) => {
      const rows = await db.query.trackedSubscriptionTable.findMany({
        columns: { serviceName: true, planName: true },
        where: eq(trackedSubscriptionTable.userId, principal.id),
      });
      const { timeZone } = await resolveUserNotificationConfig(db, principal.id);
      const { candidates } = evaluateCandidates(subscriptions, rows, getLocalDateString(new Date(), timeZone));
      return toolResult({ candidates });
    });
    if (config.writeEnabled) {
      const actor = { userId: principal.id, accessId: access.id, grantId: consent.id };
      // Keep the write-tool descriptors discoverable in staging so ChatGPT can
      // request the new scope. Do not accept their arguments without it.
      const requestWriteConsent = () => ({
        ...toolResult({ status: "additional_consent_required" }, true),
        _meta: {
          "mcp/www_authenticate": [
            `Bearer resource_metadata="${config.origin + protectedMetadata + mcpPath}", error="insufficient_scope", scope="${availableMcpScopes(config).join(" ")}"`,
          ],
        },
      });
      const write = {
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        _meta: { securitySchemes: [{ type: "oauth2", scopes: [createScope] }] },
      };
      server.registerTool("prepare_subscription_import", {
        ...write, title: config.publicMode ? "Prepare subscription import" : "Prepare subscription import in staging",
        description: "Ask before sending structured candidate fields; never send email text. Temporarily saves candidates for the user's explicit approval in SubTrack. Does not create subscriptions.",
        inputSchema: previewInput,
      }, async ({ subscriptions }) => {
        if (!can(createScope)) return requestWriteConsent();
        try { return await prepareImport(db, config, actor, subscriptions); }
        catch { return toolResult({ status: "service_unavailable" }, true); }
      });
      server.registerTool("create_subscriptions", {
        ...write, title: config.publicMode ? "Save subscriptions approved in SubTrack" : "Save subscriptions approved in SubTrack staging",
        description: "Save only the immutable candidates the user explicitly selected in SubTrack. A chat message does not replace Web approval. Users may edit details during approval. Report only returned IDs and statuses, never present original candidate details as saved values. Retry with the same batch ID; do not prepare a new batch after an uncertain result.",
        inputSchema: createImportInput,
      }, async ({ batchId }) => {
        if (!can(createScope)) return requestWriteConsent();
        try { return await createImport(db, config, actor, batchId); }
        catch { return toolResult({ status: "retry_same_batch" }, true); }
      });
    }
    return server;
  }, { maxRequestBodySize: 32 * 1024 });
  return handler.fetch(request);
}

async function getMcpBrowserSession(request: Request, db: Db, config: McpConfig) {
  const login = await createAuth(db, { requestOrigin: config.origin }).api.getSession({
    headers: request.headers,
  });
  if (!login || login.user.banned || login.session.impersonatedBy) return null;
  // A signed-in owner must still be able to revoke access after an email change.
  if (!config.publicMode && !allowsMcpAccount(config, login.user)) return null;
  return login;
}

export async function getMcpConnection(request: Request, db: Db, config: McpConfig) {
  const login = await getMcpBrowserSession(request, db, config);
  if (!login) return new Response(null, { status: 401 });
  const [grant] = await db.select().from(oauthConsent).where(and(
    eq(oauthConsent.userId, login.user.id), eq(oauthConsent.clientId, config.clientId),
  )).limit(1);
  const granted = stringsFromStorage(grant?.scopes ?? null);
  const permissions = availableMcpScopes(config).filter((scope) => granted.includes(scope));
  if (!grant || !stringsFromStorage(grant.resources).includes(config.resource)) {
    return Response.json({ status: "disconnected" } satisfies z.infer<typeof mcpConnectionSchema>);
  }

  if (!allowsMcpAccount(config, login.user)) {
    return Response.json({ status: "reconnect_required", permissions: [] } satisfies z.infer<typeof mcpConnectionSchema>);
  }

  // The OAuth session that issued a token can differ from the browser session
  // viewing settings. Only check live tokens linked to the same account.
  const now = new Date();
  const active = await db.select().from(oauthAccessToken)
    .innerJoin(session, and(eq(session.id, oauthAccessToken.sessionId), eq(session.userId, login.user.id)))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .where(and(
      eq(oauthAccessToken.userId, login.user.id),
      eq(oauthClient.clientId, config.clientId),
      eq(oauthClient.disabled, false),
      gt(oauthAccessToken.expiresAt, now),
      gt(session.expiresAt, now),
      isNull(session.impersonatedBy),
      isNull(oauthAccessToken.revoked),
      isNull(oauthAccessToken.confirmation),
    ));
  const connected = active.some(({ oauth_access_token: token }) => {
    const audiences = stringsFromStorage(token.resources);
    return audiences.length === 1 && audiences[0] === config.resource &&
      stringsFromStorage(token.scopes).some((scope) => permissions.some((granted) => granted === scope));
  });
  return Response.json({
    status: connected ? "connected" : "reconnect_required",
    permissions,
  } satisfies z.infer<typeof mcpConnectionSchema>);
}

export async function disconnectMcp(request: Request, db: Db, config: McpConfig) {
  // This browser-only operation requires the actual session and a same-origin POST.
  if (request.headers.get("origin") !== config.origin) return new Response(null, { status: 403 });
  const login = await getMcpBrowserSession(request, db, config);
  if (!login) return new Response(null, { status: 401 });
  await db.delete(oauthConsent).where(and(eq(oauthConsent.userId, login.user.id), eq(oauthConsent.clientId, config.clientId)));
  return new Response(null, { status: 204 });
}
