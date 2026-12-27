import { describe, expect, it } from 'vitest';
import { applyPrivacyHeaders } from './privacy';

function response(path: string, request?: HeadersInit, initial?: HeadersInit) {
	const headers = new Headers(initial);
	applyPrivacyHeaders(new URL(path, 'https://example.test'), new Headers(request), headers);
	return headers;
}

describe('response privacy', () => {
	it.each([
		'/ja/subscriptions/__data.json',
		'/en/calendar',
		'/analysis/',
		'/ja/me/settings',
		'/admin/users',
		'/api/subscription-icons/1',
		'/en?notificationSubscription=1',
		'/mcp-connect/import/example'
	])('prevents storage, indexing and referrer disclosure for %s', (path) => {
		const headers = response(path);
		expect(headers.get('cache-control')).toBe('private, no-store');
		expect(headers.get('x-robots-tag')).toBe('noindex');
		expect(headers.get('referrer-policy')).toBe('no-referrer');
	});

	it('keeps public pages indexable while protecting personalized layouts', () => {
		expect(response('/ja/demo').has('x-robots-tag')).toBe(false);
		const headers = response('/en/faq', { cookie: 'session=example' });
		expect(headers.has('x-robots-tag')).toBe(false);
		expect(headers.get('cache-control')).toBe('private, no-store');
	});

	it('preserves explicit no-store and public template icon policies', () => {
		const icon = response(
			'/api/template-icons/sample',
			{ cookie: 'lang=en' },
			{
				'cache-control': 'public, immutable'
			}
		);
		expect(icon.get('cache-control')).toBe('public, immutable');
		const auth = response('/api/auth/get-session', {}, { 'cache-control': 'no-store' });
		expect(auth.get('cache-control')).toBe('no-store');
	});
});
