import { building } from '$app/environment';
import { json, type Handle } from '@sveltejs/kit';
import { render } from 'svelte/server';

import MaintenancePage from '$lib/components/maintenance/MaintenancePage.svelte';
import pageCss from '$lib/components/maintenance/maintenance-page.css?inline';
import {
	getLocalePrefix,
	selectPreferredLocale,
	SUBTRACK_LOCALE_COOKIE
} from '@subtrack/domain/locale-routing';
import { normalizeLocalizedPathname } from '@subtrack/domain/public-routes';

import { sendToApi } from '$lib/server/api';
import {
	maintenanceConfigSchema, maintenanceResponseDetails, maintenanceRestricted,
	type MaintenanceConfig
} from '@subtrack/schemas/maintenance';

async function readViaApi(event: Parameters<Handle>[0]['event']): Promise<MaintenanceConfig> {
	try {
		// Only the private API Worker reads KV. This call needs neither session cookies nor D1.
		const response = await sendToApi(event, new Request(new URL('/_subtrack/maintenance', event.url)));
		if (!response.ok) return maintenanceRestricted;
		return maintenanceConfigSchema.parse(await response.json());
	} catch {
		return maintenanceRestricted;
	}
}
const publicPages = new Set([
	'/',
	'/demo',
	'/faq',
	'/terms',
	'/privacy',
	'/commercial-transactions',
	'/push'
]);
const publicFiles = new Set([
	'/robots.txt',
	'/sitemap.xml',
	'/favicon.png',
	'/apple-touch-icon.png',
	'/manifest.webmanifest',
	'/service-worker.js'
]);
export const createMaintenanceHandle = (readConfig = readViaApi): Handle => async ({ event, resolve }) => {
	if (building) return resolve(event);
	const { url, request } = event;
	const path = normalizeLocalizedPathname(url.pathname);
	const readOnly = request.method === 'GET' || request.method === 'HEAD';

	if (
		readOnly &&
		(publicFiles.has(path) ||
			path.startsWith('/_app/') ||
			path.startsWith('/images/') ||
			path.startsWith('/hero/') ||
			path.startsWith('/.well-known/'))
	) {
		return resolve(event);
	}

	// These routes are guarded by the API Worker where the operation executes.
	// Keep private routes out of the public response even during maintenance.
	if (path === '/api' || path.startsWith('/api/') || path === '/_subtrack' || path.startsWith('/_subtrack/')) {
		return resolve(event);
	}
	const config = await readConfig(event);
	const isAnonymousPublicPage = config.mode === 'app' && readOnly && publicPages.has(path);
	const blocked = config.mode !== 'off' && !isAnonymousPublicPage;
	if (!blocked) {
		if (isAnonymousPublicPage) {
			event.locals.maintenanceAnonymousPage = true;
			const response = await resolve(event);
			const headers = new Headers(response.headers);
			headers.set('Cache-Control', 'no-store');
			return new Response(response.body, {
				status: response.status,
				statusText: response.statusText,
				headers
			});
		}

		return resolve(event);
	}

	const locale =
		getLocalePrefix(url.pathname) ??
		selectPreferredLocale({
			cookieLocale: event.cookies.get(SUBTRACK_LOCALE_COOKIE),
			acceptLanguage: request.headers.get('accept-language')
		});
	const { resumeAt, message, headers } = maintenanceResponseDetails(config, locale);
	const status = 503;
	const maintenance = { locale, resumeAt };
	if (event.isDataRequest) return json({ message, maintenance }, { status, headers });
	if (request.headers.get('x-sveltekit-action') === 'true') {
		return json({ type: 'error', status, error: { message, maintenance } }, { status, headers });
	}
	if (
		path === '/api' ||
		path.startsWith('/api/') ||
		(!readOnly && !request.headers.get('accept')?.includes('text/html'))
	) {
		return json({ code: 'maintenance', message, resumeAt }, { status, headers });
	}
	const { body } = render(MaintenancePage, { props: { ...maintenance, pathname: url.pathname } });
	return new Response(
		request.method === 'HEAD'
			? null
			: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${message} | SubTrack</title><style>body{margin:0}.maintenance{box-sizing:border-box}${pageCss}</style></head><body>${body}</body></html>`,
		{
			status,
			headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }
		}
	);
};

export const handleMaintenance = createMaintenanceHandle();
