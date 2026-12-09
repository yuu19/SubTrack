import { describe, expect, it } from 'vitest';
import { classifyPushEnvironment, type PushCapabilities } from './pwa-environment';

const browser: PushCapabilities = {
	userAgent: 'Chrome',
	platform: 'Win32',
	maxTouchPoints: 0,
	standalone: false,
	hasPushApis: false,
	secureContext: true
};

describe('device-specific PWA notification guidance', () => {
	const iphone = { userAgent: 'iPhone; CPU iPhone OS 16_4 like Mac OS X', platform: 'iPhone' };

	it('shows installation instructions for a compatible iPhone browser without Push APIs', () => {
		expect(classifyPushEnvironment({ ...browser, ...iphone })).toMatchObject({
			kind: 'apple-install',
			standalone: false,
			platform: 'apple-mobile'
		});
	});

	it('does not mistake exposed API constructors for an installed Apple web app', () => {
		expect(classifyPushEnvironment({ ...browser, ...iphone, hasPushApis: true }).kind).toBe(
			'apple-install'
		);
	});

	it('uses a cautious install guide when iPad desktop-mode omits the version', () => {
		expect(
			classifyPushEnvironment({
				...browser,
				userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605',
				platform: 'MacIntel',
				maxTouchPoints: 5
			})
		).toMatchObject({ kind: 'apple-install', platform: 'apple-mobile' });
	});

	it('does not instruct a known older OS or standalone without APIs to install', () => {
		const old = classifyPushEnvironment({
			...browser,
			...iphone,
			userAgent: 'iPhone; CPU iPhone OS 16_3 like Mac OS X'
		});
		const installed = classifyPushEnvironment({ ...browser, ...iphone, standalone: true });
		expect([old.kind, installed.kind]).toEqual(['unsupported', 'unsupported']);
	});

	it('allows Push on supported installed iPhone and on Android or desktop without installing', () => {
		for (const surface of [
			{ ...iphone, standalone: true },
			{ userAgent: 'Chrome Android', platform: 'Linux arm' },
			{}
		]) {
			expect(classifyPushEnvironment({ ...browser, ...surface, hasPushApis: true }).kind).toBe(
				'ready'
			);
		}
	});

	it('does not infer feature support from UA or use Push in an insecure context', () => {
		expect(
			classifyPushEnvironment({ ...browser, ...iphone, hasPushApis: true, secureContext: false })
				.kind
		).toBe('unsupported');
		expect(classifyPushEnvironment({ ...browser, userAgent: 'Chrome Android' }).kind).toBe(
			'unsupported'
		);
	});
});
