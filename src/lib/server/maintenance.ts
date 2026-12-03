import { dev } from '$app/environment';
import { json, type Handle } from '@sveltejs/kit';
import { render } from 'svelte/server';
import { z } from 'zod';
import MaintenancePage from '$lib/components/maintenance/MaintenancePage.svelte';
import pageCss from '$lib/components/maintenance/maintenance-page.css?inline';
import {
	getLocalePrefix,
	selectPreferredLocale,
	SUBTRACK_LOCALE_COOKIE
} from '$lib/locale-routing';
import { normalizeLocalizedPathname } from '$lib/server/public-routes';

export const MAINTENANCE_KEY = 'maintenance';
const configSchema = z.strictObject({
	mode: z.enum(['off', 'app', 'all']),
	pauseBackground: z.boolean().default(false),
	resumeAt: z.iso.datetime({ offset: true }).optional()
});
type MaintenanceConfig = z.infer<typeof configSchema>;
const off: MaintenanceConfig = { mode: 'off', pauseBackground: false };
const restricted: MaintenanceConfig = { mode: 'all', pauseBackground: true };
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
const backgroundEndpoints = new Set([
	'/api/auth/stripe/webhook',
	'/api/stripe/webhook',
	'/api/notifications/dispatch'
]);

async function readMaintenance(kv?: KVNamespace): Promise<MaintenanceConfig> {
	if (!kv) return dev ? off : restricted;
	try {
		const raw = await kv.get(MAINTENANCE_KEY, 'text');
		return raw === null ? off : configSchema.parse(JSON.parse(raw));
	} catch {
		// An unavailable configuration must not reopen write paths during a migration.
		return restricted;
	}
}

export const handleMaintenance: Handle = async ({ event, resolve }) => {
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

	const config = await readMaintenance(event.platform?.env.kv);
	const isBackground = request.method === 'POST' && backgroundEndpoints.has(path);
	const isAnonymousPublicPage = config.mode === 'app' && readOnly && publicPages.has(path);
	const blocked = isBackground
		? config.pauseBackground
		: config.mode !== 'off' && !isAnonymousPublicPage;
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
	const resumeMs = config.resumeAt ? Date.parse(config.resumeAt) - Date.now() : 0;
	const resumeAt = resumeMs > 0 ? config.resumeAt : undefined;
	const headers = {
		'Cache-Control': 'no-store',
		'Retry-After': String(resumeAt ? Math.ceil(resumeMs / 1000) : 300),
		'Content-Language': locale
	};
	const status = 503;
	const message =
		locale === 'ja' ? 'ただいまメンテナンス中です' : 'SubTrack is undergoing maintenance';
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
