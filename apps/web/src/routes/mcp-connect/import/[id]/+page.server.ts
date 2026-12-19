import type { ImportResult } from '$lib/components/mcp/ImportResults.svelte';
import type { Candidate } from '$lib/components/mcp/ImportReview.svelte';
import { error, type RequestEvent } from '@sveltejs/kit';
import { selectPreferredLocale, SUBTRACK_LOCALE_COOKIE } from '@subtrack/domain/locale-routing';
import { sendToApi } from '$lib/server/api';

type Review = {
	account: string;
	staging: boolean;
	results: ImportResult[] | null;
	expiresAt: number;
	approvedIds: number[] | null;
	today: string;
	candidates: Candidate[];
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
	const base = { id, endpoint, locale };
	if (response.status === 401) return { ...base, review: null };
	if (!response.ok) {
		const temporary = response.status >= 500 || response.status === 429;
		error(
			temporary ? 503 : 404,
			temporary
				? locale === 'ja'
					? '現在、承認状態を確認できません。しばらくしてから同じリンクを開いてください。'
					: 'Status unavailable. Try the same link again later.'
				: locale === 'ja'
					? 'このリンクは利用できません。ChatGPTで登録結果を確認し、必要な候補だけを準備し直してください。'
					: 'Link unavailable. Check results in ChatGPT before preparing only the missing candidates.'
		);
	}
	return { ...base, review: (await response.json()) as Review };
}
