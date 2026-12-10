import { describe, expect, it } from "vitest";
import { isMcpStagingAccount, isMcpStagingRequest } from "./staging-policy";

describe("read-only MCP staging boundary", () => {
  const origin = "https://subtrack-mcp-staging-web.example.workers.dev";
  it("allows the MCP / OAuth handshake but never dispatches subscription, billing or email signup writes", () => {
    for (const [path, method] of [
      ["/api/mcp", "POST"],
      ["/api/auth/callback/google", "GET"],
      ["/api/auth/oauth2/token", "POST"],
      ["/.well-known/oauth-protected-resource/api/mcp", "GET"],
    ]) expect(isMcpStagingRequest(new Request(origin + path, { method }), origin)).toBe(true);
    for (const path of [
      "/api/auth/sign-up/email", "/api/billing/checkout", "/api/v1/subscriptions", "/_subtrack/subscriptions/create",
    ]) expect(isMcpStagingRequest(new Request(origin + path, { method: "POST" }), origin)).toBe(false);
    expect(isMcpStagingRequest(new Request("https://subtracknotify.com/api/mcp"), origin)).toBe(false);
    expect(isMcpStagingRequest(new Request(origin + "/api/mcp"), undefined)).toBe(false);
  });

  it("admits only the one verified staging email and fails closed if not configured", () => {
    const tester = { email: "tester@example.test", emailVerified: true };
    expect(isMcpStagingAccount("Tester@example.test", tester)).toBe(true);
    expect(isMcpStagingAccount(undefined, tester)).toBe(false);
    expect(isMcpStagingAccount("other@example.test", tester)).toBe(false);
    expect(isMcpStagingAccount(tester.email, { ...tester, emailVerified: false })).toBe(false);
  });
});
