import { normalizeLocalizedPathname, isAccountPath } from '@subtrack/domain/public-routes';

export function applyPrivacyHeaders(url: URL, request: Headers, headers: Headers) {
	const path = normalizeLocalizedPathname(url.pathname);
	const sensitive =
		isAccountPath(path) ||
		/^\/(admin|mcp-connect|api|_subtrack)(\/|$)/.test(path) ||
		url.searchParams.has('notificationSubscription');
	const cacheControl = headers.get('cache-control');
	const publicIcon =
		path.startsWith('/api/template-icons/') &&
		cacheControl?.startsWith('public,') &&
		!headers.has('set-cookie');
	if (publicIcon) return;

	if (sensitive) {
		headers.set('X-Robots-Tag', 'noindex');
		headers.set('Referrer-Policy', 'no-referrer');
	}
	// Public pages can include the signed-in layout, including in SvelteKit data responses.
	if (cacheControl === 'no-store') return;
	if (sensitive || request.has('cookie') || headers.has('set-cookie')) {
		headers.set('Cache-Control', 'private, no-store');
	}
}
