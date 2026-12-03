import { paraglideMiddleware } from '$lib/paraglide/server';
import { sentryHandle, initCloudflareSentryHandle } from '@sentry/sveltekit';
import { error, redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/environment';
import { THEMES } from '@subtrack/domain/constant';
import { isPublicDemoPathname } from '@subtrack/domain/public-routes';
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
import { appendApiCookies, forwardPublicApi, loadFromApi, webRpc } from '$lib/server/api';

const handleTransport: Handle = async ({ event, resolve }) => {
	event.locals.apiCookies = [];
	const canonical = stripLocalePrefix(event.url.pathname);
	if (canonical === '/_subtrack' || canonical.startsWith('/_subtrack/')) {
		return new Response('Not found', { status: 404 });
	}
	if (canonical === '/api' || canonical.startsWith('/api/')) {
		return forwardPublicApi(event, canonical);
	}

	const { request, url } = event;
	const isPage = request.method === 'GET' && !isHtmlLocaleRedirectExcludedPath(url.pathname);
	if (isPage && hasUnsupportedTwoLetterLocalePrefix(url.pathname)) error(404, 'Not found');
	const isAdmin = canonical === '/admin' || canonical.startsWith('/admin/');
	const needsAccess =
		isAdmin ||
		['/me', '/subscriptions'].some(
			(prefix) => canonical === prefix || canonical.startsWith(prefix + '/')
		);
	const html =
		request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html');
	let context: { locale: string | null; theme: string | null } | undefined;
	if (
		!building &&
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
	if (isPage && !hasLocalePrefix(url.pathname)) {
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
			enableLogs: false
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
	handleTransport,
	handleParaglide,
	sentryHandleConfigured ?? noopHandle,
	sentryHandle(),
	preloadFonts
);
