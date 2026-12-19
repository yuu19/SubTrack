import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { isMcpStagingAccount } from "./staging-policy";
import type { Bindings } from "../request-context";

export const mcpPath = "/api/mcp";
export const mcpLoginPath = "/mcp-connect/login";
export const mcpConsentPath = "/mcp-connect/consent";
const mcpReconnectPath = "/mcp-connect/reconnect";
const mcpSettingsPath = "/mcp-connect/settings";
export const profileScope = "mcp:profile";
export const previewScope = "mcp:preview";
export const mcpScopes: (typeof profileScope | typeof previewScope)[] = [profileScope, previewScope];
export const createScope = "mcp:create";
export const availableMcpScopes = (config: McpConfig): (typeof mcpScopes[number] | typeof createScope)[] =>
  config.writeEnabled ? [...mcpScopes, createScope] : mcpScopes;
export const protectedMetadata = "/.well-known/oauth-protected-resource";
export const issuerMetadata = "/.well-known/oauth-authorization-server/api/auth";
export const isMcpMetadata = (path: string) =>
  path === protectedMetadata || path === protectedMetadata + mcpPath || path === issuerMetadata;

const clientPattern = /^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]+\/)?client\.json$/;
const callbackPattern = /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/;

export function mcpConfig(env: Bindings, requestOrigin: string) {
  if (env?.MCP_ENABLED !== "true" || !env.MCP_ORIGIN || !env.MCP_CLIENT_ID || !env.MCP_REDIRECT_URI) return;
  let origin: URL;
  try { origin = new URL(env.MCP_ORIGIN); } catch { return; }
  const loopback = origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname);
  if ((!loopback && origin.protocol !== "https:") || origin.origin !== env.MCP_ORIGIN ||
      origin.origin !== requestOrigin || !clientPattern.test(env.MCP_CLIENT_ID) ||
      !callbackPattern.test(env.MCP_REDIRECT_URI)) return;
  // A staging binding must never fall back to a public account policy.
  const staging = env.MCP_STAGING_MODE === "true" || process.env.MCP_STAGING_MODE === "true";
  const stagingEmail = staging
    ? (env.MCP_STAGING_TEST_EMAIL ?? process.env.MCP_STAGING_TEST_EMAIL)?.trim().toLowerCase()
    : undefined;
  const publicMode = env.MCP_PUBLIC_MODE === "true";
  if (staging && (!stagingEmail || publicMode)) return;
  if (publicMode && (loopback || env.MCP_STAGING_TEST_EMAIL !== undefined ||
      (env.MCP_STAGING_MODE !== undefined && env.MCP_STAGING_MODE !== "false"))) return;
  const scheduled = env.MCP_IMPORT_CLEANUP_ENABLED === "true" && (staging || env.CRON_ENABLED === "true");
  return {
    writeEnabled: env.MCP_WRITE_ENABLED === "true" && scheduled && (staging || publicMode),
    publicMode,
    stagingEmail,
    origin: origin.origin,
    issuer: origin.origin + "/api/auth",
    resource: origin.origin + mcpPath,
    clientId: env.MCP_CLIENT_ID,
    redirectUri: env.MCP_REDIRECT_URI,
  };
}
export type McpConfig = NonNullable<ReturnType<typeof mcpConfig>>;

export function allowsMcpAccount(config: McpConfig, account: { email: string; emailVerified: boolean }) {
  if (config.stagingEmail) return isMcpStagingAccount(config.stagingEmail, account);
  // Preserve the original read-only integration when public mode is off.
  return !config.publicMode || account.emailVerified;
}

export async function digestMcpToken(token: string, type: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("subtrack-mcp:" + type + ":" + token));
  return "subtrack-mcp:" + type + ":" + Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Negotiate the one client authentication method offered by this isolated preview.
function supportsPublicClientAuth(document: {
  token_endpoint_auth_methods_supported?: unknown;
  token_endpoint_auth_method?: unknown;
}) {
  const methods = document.token_endpoint_auth_methods_supported;
  if (methods !== undefined) {
    return Array.isArray(methods) &&
      methods.every((method) => typeof method === "string") &&
      methods.includes("none");
  }
  return document.token_endpoint_auth_method === undefined || document.token_endpoint_auth_method === "none";
}

export function mcpPlugins(config: McpConfig) {
  return [
    mcp({
      resource: config.resource,
      loginPage: mcpLoginPath,
      consentPage: mcpConsentPath,
      scopes: availableMcpScopes(config),
      grantTypes: ["authorization_code"],
      accessTokenExpiresIn: 600,
      codeExpiresIn: 120,
      disableJwtPlugin: true,
      refreshTokenReuseInterval: 0,
      storeTokens: { hash: digestMcpToken },
      allowDynamicClientRegistration: false,
      advertisedMetadata: { token_endpoint_auth_methods_supported: ["none"] },
    }),
    cimd({
      metadataProfile: "mcp-2026-07-28",
      async fetchClientMetadataResource(input, init) {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        // This rollout supports one operator-pinned HTTPS client document only.
        // Never fetch a hostname, redirect, or auxiliary URL from OAuth input.
        if (url !== config.clientId) return new Response(null, { status: 403 });
        const response = await fetch(config.clientId, { method: "GET", redirect: "manual", signal: init?.signal, headers: { accept: "application/json" } });
        if (!response.ok) return response;
        if (!/^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return new Response(null, { status: 400 });
        const reader = response.body?.getReader();
        if (!reader) return new Response(null, { status: 400 });
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 16_384) {
            await reader.cancel();
            return new Response(null, { status: 413 });
          }
          chunks.push(value);
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const doc = JSON.parse(new TextDecoder().decode(bytes));
        if (doc?.client_id !== config.clientId || !Array.isArray(doc.redirect_uris) ||
            !doc.redirect_uris.includes(config.redirectUri) ||
            !supportsPublicClientAuth(doc)) {
          return new Response(null, { status: 400 });
        }
        // Only pass the single verified callback and negotiated method to Better Auth.
        return Response.json({
          client_id: doc.client_id,
          client_name: "ChatGPT",
          redirect_uris: [config.redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code"],
          response_types: ["code"],
        });
      },
    }),
  ] as const;
}

// Better Auth may emit a JSON redirect envelope after the Service Binding loses
// browser navigation headers. Keep interactive authorize / Google callbacks
// navigable, without granting a new redirect target.
export async function mcpBrowserRedirect(response: Response, config: McpConfig) {
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("application/json")) return response;
  const body = await response.clone().json() as { redirect?: boolean; url?: string };
  if (body.redirect !== true || typeof body.url !== "string") return response;
  const url = new URL(body.url, config.origin);
  const ownPage = url.origin === config.origin && ([mcpLoginPath, mcpConsentPath, mcpReconnectPath, mcpSettingsPath, "/api/auth/error"].includes(url.pathname) ||
    (config.writeEnabled && /^\/mcp-connect\/import\/[0-9a-f-]{36}$/.test(url.pathname)));
  const callback = url.origin + url.pathname === config.redirectUri && !url.username && !url.password;
  if (!ownPage && !callback) return response;
  const headers = new Headers(response.headers);
  headers.set("Location", url.href);
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.delete("Content-Type");
  headers.delete("Content-Length");
  return new Response(null, { status: 302, headers });
}
