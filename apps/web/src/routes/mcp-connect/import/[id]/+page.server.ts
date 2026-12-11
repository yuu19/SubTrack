import { error, type RequestEvent } from '@sveltejs/kit';
import { selectPreferredLocale, SUBTRACK_LOCALE_COOKIE } from '@subtrack/domain/locale-routing';
import { sendToApi } from '$lib/server/api';

type Review = {
	account: string;
	expiresAt: number;
	approvedIds: number[] | null;
	candidates: {
		id: number;
		serviceName: string;
		planName: string | null;
		amount: number;
		currency: string;
		cycle: string;
		firstPaymentDate: string | null;
		nextBillingDate: string;
		billingDay: number | null;
	}[];
};

export async function load(event: RequestEvent) {
	const id = event.params.id ?? '';
	if (!/^[0-9a-f-]{36}$/.test(id)) error(404);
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
	const endpoint = '/api/mcp/import/' + id;
	const response = await sendToApi(
		event,
		new Request(new URL(endpoint, event.url), {
			headers: { cookie: event.request.headers.get('cookie') ?? '' }
		})
	);
	if (response.status === 401) return { id, endpoint, locale, review: null };
	if (!response.ok)
		error(
			response.status === 503 ? 503 : 404,
			locale === 'ja'
				? 'この確認リンクは利用できません。ChatGPTから新しい候補を準備してください。'
				: 'This review link is unavailable. Prepare a new import in ChatGPT.'
		);
	return { id, endpoint, locale, review: (await response.json()) as Review };
}
