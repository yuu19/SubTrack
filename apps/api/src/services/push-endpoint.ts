// Only browser push gateways, never follow an arbitrary stored URL.
export function isSupportedPushEndpoint(value: string): boolean {
  if (!value || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || url.pathname === "/") return false;
    return ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "push.services.mozilla.com"].includes(url.hostname) ||
      /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname) ||
      /^[a-z0-9-]+\.push\.apple\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}
