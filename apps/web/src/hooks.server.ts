import { paraglideMiddleware } from '$lib/paraglide/server';
import {
	handleErrorWithSentry,
	initCloudflareSentryHandle,
	sentryHandle,
	setTag
} from '@sentry/sveltekit';
import { error, redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/environment';
import { THEMES } from '@subtrack/domain/constant';
import { applyPrivacyHeaders } from '$lib/server/privacy';
import { handleMaintenance } from '$lib/server/maintenance';
import { isAccountPath, isPublicDemoPathname } from '@subtrack/domain/public-routes';
import {
	hasLocalePrefix,
	hasUnsupportedTwoLetterLocalePrefix,
	isAppLocale,
	isHtmlLocaleRedirectExcludedPath,
	localizePathname,
	selectPreferredLocale,
	stripLocalePrefix,
	SUBTRACK_LOCALE_COOKIE
} from '@subtrack/domain/locale-routing';
import {
	appendApiCookies,
	forwardPublicApi,
	loadFromApi,
	requestIdHeader,
	webRequestId,
	webRpc
} from '$lib/server/api';

const correlateRequest: Handle = async ({ event, resolve }) => {
	const id = webRequestId(event);
	setTag('subtrack.worker', 'web');
	setTag('subtrack.request_id', id);
	const response = await resolve(event);
	const headers = new Headers(response.headers);
	headers.set(requestIdHeader, id);
	applyPrivacyHeaders(event.url, event.request.headers, headers);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
};

export const handleError = handleErrorWithSentry();

const handleTransport: Handle = async ({ event, resolve }) => {
	event.locals.apiCookies = [];
	const canonical = stripLocalePrefix(event.url.pathname);
	if (canonical === '/_subtrack' || canonical.startsWith('/_subtrack/')) {
		return new Response('Not found', { status: 404 });
	}
	const metadata = [
		'/.well-known/oauth-protected-resource',
		'/.well-known/oauth-protected-resource/api/mcp',
		'/.well-known/oauth-authorization-server/api/auth'
	].includes(event.url.pathname);
	if (metadata || canonical === '/api' || canonical.startsWith('/api/')) {
		return forwardPublicApi(event, canonical);
	}

	const { request, url } = event;
	const isPage = request.method === 'GET' && !isHtmlLocaleRedirectExcludedPath(url.pathname);
	if (isPage && hasUnsupportedTwoLetterLocalePrefix(url.pathname)) error(404, 'Not found');
	const isAdmin = canonical === '/admin' || canonical.startsWith('/admin/');
	const needsAccess = isAdmin || isAccountPath(canonical);
	const html =
		request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html');
	let context: { locale: string | null; theme: string | null } | undefined;
	if (
		!building &&
		!event.locals.maintenanceAnonymousPage &&
		!isPublicDemoPathname(canonical) &&
		(needsAccess || (request.headers.has('cookie') && (html || isPage)))
	) {
		try {
			const response = await webRpc(event).context.$get();
			if (response.status !== 200) {
				if (needsAccess) return response as unknown as Response;
			} else {
				context = await loadFromApi(Promise.resolve(response));
			}
		} catch (err) {
			if (needsAccess) throw err;
		}
	}
	if (isPage && !hasLocalePrefix(url.pathname) && !url.pathname.startsWith('/mcp-connect/')) {
		const locale = selectPreferredLocale({
			userLocale: isAppLocale(context?.locale) ? context.locale : null,
			cookieLocale: event.cookies.get(SUBTRACK_LOCALE_COOKIE),
			acceptLanguage: request.headers.get('accept-language')
		});
		const dest = new URL(url);
		dest.pathname = localizePathname(url.pathname, locale);
		redirect(302, dest.pathname + dest.search);
	}
	const theme = context?.theme;
	const activeTheme = theme && THEMES.includes(theme as (typeof THEMES)[number]) ? theme : 'rose';
	const response = await resolve(event, {
		transformPageChunk: ({ html }) =>
			html.replace('%theme%', activeTheme).replace('%themeClass%', `theme-${activeTheme}`)
	});
	return appendApiCookies(event, response);
};

const preloadFonts: Handle = async ({ event, resolve }) => {
	const response = await resolve(event, { preload: ({ type }) => type === 'font' });

	return response;
};

const serverDsn = process.env.SENTRY_DSN;
const sentryHandleConfigured: Handle | undefined = serverDsn
	? initCloudflareSentryHandle({
			dsn: serverDsn,
			sendDefaultPii: false,
			tracesSampleRate: 0.1,
			enableLogs: false,
			beforeSend(event) {
				delete event.request;
				delete event.user;
				delete event.breadcrumbs;
				if (event.contexts?.trace) delete event.contexts.trace.data;
				return event;
			},
			beforeSendTransaction(event) {
				delete event.request;
				delete event.user;
				delete event.breadcrumbs;
				if (event.contexts?.trace) delete event.contexts.trace.data;
				// The proxy covers dynamic API paths, so keep trace IDs and timing only.
				event.transaction = 'SubTrack Web';
				event.spans = event.spans?.map((span) => ({
					trace_id: span.trace_id,
					span_id: span.span_id,
					parent_span_id: span.parent_span_id,
					op: span.op,
					origin: span.origin,
					status: span.status,
					start_timestamp: span.start_timestamp,
					timestamp: span.timestamp,
					data: {}
				}));
				return event;
			}
		})
	: undefined;
const noopHandle: Handle = async ({ event, resolve }) => resolve(event);

const handleParaglide: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, ({ request, locale }) => {
		event.request = request;

		return resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', locale)
		});
	});

export const handle = sequence(
	sentryHandleConfigured ?? noopHandle,
	sentryHandle({ handleUnknownRoutes: true }),
	correlateRequest,
	handleMaintenance,
	handleTransport,
	handleParaglide,
	preloadFonts
);
