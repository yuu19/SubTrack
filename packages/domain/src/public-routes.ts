import { stripLocalePrefix } from "./locale-routing";

const stripTrailingSlash = (pathname: string) =>
  pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

export const normalizeLocalizedPathname = (pathname: string) => {
  return stripTrailingSlash(stripLocalePrefix(pathname));
};

export const isPublicDemoPathname = (pathname: string) =>
  normalizeLocalizedPathname(pathname) === "/demo";

const accountPaths = ["/me", "/subscriptions", "/calendar", "/analysis"];

export const isAccountPath = (canonical: string) =>
  accountPaths.some((prefix) => canonical === prefix || canonical.startsWith(prefix + "/"));
