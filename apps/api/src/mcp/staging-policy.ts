const methods = new Map<string, readonly string[]>([
  ["/_subtrack/maintenance", ["GET"]],
  ["/_subtrack/context", ["GET"]],
  ["/api/mcp", ["GET", "POST", "DELETE"]],
  ["/api/mcp/disconnect", ["POST"]],
  ["/api/auth/get-session", ["GET"]],
  ["/api/auth/sign-in/social", ["POST"]],
  ["/api/auth/callback/google", ["GET"]],
  ["/api/auth/oauth2/authorize", ["GET"]],
  ["/api/auth/oauth2/consent", ["POST"]],
  ["/api/auth/oauth2/token", ["POST"]],
  ["/api/auth/oauth2/revoke", ["POST"]],
  ["/.well-known/oauth-authorization-server/api/auth", ["GET", "HEAD"]],
  ["/.well-known/oauth-protected-resource", ["GET", "HEAD"]],
  ["/.well-known/oauth-protected-resource/api/mcp", ["GET", "HEAD"]],
]);

export function isMcpStagingRequest(request: Request, origin: string | undefined) {
  const url = new URL(request.url);
  return Boolean(origin && url.origin === origin && methods.get(url.pathname)?.includes(request.method));
}

export function isMcpStagingAccount(
  allowedEmail: string | undefined,
  account: { email: string; emailVerified: boolean } | null | undefined,
) {
  const allowed = allowedEmail?.trim().toLowerCase();
  return Boolean(allowed && account?.emailVerified && account.email.trim().toLowerCase() === allowed);
}
