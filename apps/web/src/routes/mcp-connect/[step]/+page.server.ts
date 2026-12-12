import { error, type RequestEvent } from '@sveltejs/kit';
import { selectPreferredLocale, SUBTRACK_LOCALE_COOKIE } from '@subtrack/domain/locale-routing';
import { sendToApi } from '$lib/server/api';

export async function load(event: RequestEvent) {
	const step = event.params.step;
	if (
		step !== 'login' &&
		step !== 'consent' &&
		step !== 'disconnect' &&
		step !== 'settings' &&
		step !== 'reconnect'
	)
		error(404);
	const response = await sendToApi(
		event,
		new Request(new URL('/.well-known/oauth-protected-resource/api/mcp', event.url))
	);
	if (!response.ok) error(response.status === 503 ? 503 : 404);
	event.setHeaders({
		'Cache-Control': 'no-store',
		'Referrer-Policy': 'no-referrer',
		'X-Frame-Options': 'DENY',
		'X-Robots-Tag': 'noindex'
	});
	const locale = selectPreferredLocale({
		cookieLocale: event.cookies.get(SUBTRACK_LOCALE_COOKIE),
		acceptLanguage: event.request.headers.get('accept-language')
	});
	const query = signedQuery(event);
	const base = { locale, query: '', account: null };
	if (step === 'settings' || step === 'disconnect') return { ...base, step: 'settings' as const };
	if (step === 'reconnect' || !query) return { ...base, step: 'reconnect' as const };
	if (step === 'login') return { ...base, step, query };
	const login = await sendToApi(
		event,
		new Request(new URL('/api/auth/get-session', event.url), {
			headers: { cookie: event.request.headers.get('cookie') ?? '' }
		})
	);
	const session = login.ok ? ((await login.json()) as { user?: { email?: string } } | null) : null;
	if (!session?.user?.email) return { ...base, step: 'reconnect' as const };
	return { step: 'consent' as const, locale, query, account: session.user.email };
}

function signedQuery(event: RequestEvent) {
	if (!event.url.searchParams.has('sig') || event.url.search.length > 4096) return null;
	return event.url.search.slice(1);
}
