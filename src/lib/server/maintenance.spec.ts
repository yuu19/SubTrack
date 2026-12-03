import { describe, expect, it, vi } from 'vitest';
import { handleMaintenance } from './maintenance';

const environment = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/environment', () => environment);

const maintenanceRequest = (
	path: string,
	config: unknown,
	options: {
		method?: string;
		isDataRequest?: boolean;
		headers?: HeadersInit;
		missingBinding?: boolean;
	} = {}
) => {
	const url = new URL(path, 'https://test.example');
	const resolve = vi.fn(async () => new Response('from application'));
	const get = vi.fn(async () => {
		if (config instanceof Error) throw config;
		return config === null || typeof config === 'string' ? config : JSON.stringify(config);
	});
	const locals: App.Locals = {} as App.Locals;
	const input = {
		event: {
			url,
			request: new Request(url, options),
			platform: { env: options.missingBinding ? {} : { kv: { get } } },
			locals,
			isDataRequest: options.isDataRequest ?? false,
			cookies: { get: () => undefined }
		},
		resolve
	} as unknown as Parameters<typeof handleMaintenance>[0];
	return { response: handleMaintenance(input), resolve, get, locals };
};

describe('maintenance gate', () => {
	it('returns a localized 503 before resolving the route and keeps the original pathname', async () => {
		const { response, resolve } = maintenanceRequest('/en/subscriptions?private=value', {
			mode: 'app',
			resumeAt: '2099-12-04T02:00:00+09:00'
		});
		const result = await response;
		expect(resolve).not.toHaveBeenCalled();
		expect(result.status).toBe(503);
		expect(result.headers.get('cache-control')).toBe('no-store');
		expect(Number(result.headers.get('retry-after'))).toBeGreaterThan(0);
		expect(result.headers.get('content-language')).toBe('en');
		const html = await result.text();
		expect(html).toContain('SubTrack is undergoing maintenance');
		expect(html).toContain('JST');
		expect(html).toContain('href="/ja/subscriptions"');
		expect(html).not.toContain('private=value');
	});

	it.each(['/', '/en/demo', '/ja/terms', '/en/faq/'])(
		'keeps public reads on %s in app mode',
		async (path) => {
			const { response, locals } = maintenanceRequest(path, { mode: 'app' });
			const result = await response;
			expect(await result.text()).toBe('from application');
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(locals.maintenanceAnonymousPage).toBe(true);
		}
	);

	it('keeps robots available and blocks writes to otherwise public pages', async () => {
		const robots = maintenanceRequest('/robots.txt', { mode: 'all', pauseBackground: true });
		expect((await robots.response).status).toBe(200);
		expect(robots.get).not.toHaveBeenCalled();
		expect(
			(await maintenanceRequest('/ja', { mode: 'app' }, { method: 'POST' }).response).status
		).toBe(503);
	});

	it.each(['/api/auth/stripe/webhook', '/api/stripe/webhook', '/api/notifications/dispatch'])(
		'lets %s reach its original verification unless background work is paused',
		async (path) => {
			const options = { method: 'POST' };
			const allowed = maintenanceRequest(path, { mode: 'all' }, options);
			expect((await allowed.response).status).toBe(200);
			expect(allowed.resolve).toHaveBeenCalledOnce();
			const stopped = maintenanceRequest(path, { mode: 'all', pauseBackground: true }, options);
			const result = await stopped.response;
			expect(stopped.resolve).not.toHaveBeenCalled();
			expect(result.status).toBe(503);
			expect(await result.json()).toMatchObject({ code: 'maintenance' });
		}
	);

	it('supplies typed errors for page data and enhanced actions', async () => {
		const config = { mode: 'app' };
		const data = await maintenanceRequest('/en/subscriptions', config, { isDataRequest: true })
			.response;
		expect(await data.json()).toMatchObject({ maintenance: { locale: 'en' } });
		expect(data.status).toBe(503);
		const action = await maintenanceRequest('/ja/subscriptions?/create', config, {
			method: 'POST',
			headers: { 'x-sveltekit-action': 'true' }
		}).response;
		expect(await action.json()).toMatchObject({
			type: 'error',
			status: 503,
			error: { maintenance: { locale: 'ja' } }
		});
	});

	it.each([new Error('KV unavailable'), { mode: 'unknown' }, 'null', '{broken', ''])(
		'keeps writes blocked when configuration is unavailable',
		async (config) => {
			expect(
				(
					await maintenanceRequest('/api/notifications/dispatch', config, { method: 'POST' })
						.response
				).status
			).toBe(503);
		}
	);

	it('treats an absent key as off and returns an empty body for HEAD', async () => {
		expect((await maintenanceRequest('/ja/subscriptions', null).response).status).toBe(200);
		const head = await maintenanceRequest('/', { mode: 'all' }, { method: 'HEAD' }).response;
		expect(head.status).toBe(503);
		expect(await head.text()).toBe('');
	});
	it('blocks production when the KV binding is missing', async () => {
		const { response, resolve } = maintenanceRequest('/ja/subscriptions', null, {
			missingBinding: true
		});
		expect((await response).status).toBe(503);
		expect(resolve).not.toHaveBeenCalled();
	});

	it('allows development without KV', async () => {
		environment.dev = true;
		try {
			const { response, resolve } = maintenanceRequest('/ja/subscriptions', null, {
				missingBinding: true
			});
			expect((await response).status).toBe(200);
			expect(resolve).toHaveBeenCalledOnce();
		} finally {
			environment.dev = false;
		}
	});

	it('reads each setting as requests switch from off to maintenance and back', async () => {
		const input = { method: 'POST' };
		const path = '/api/notifications/dispatch';
		for (const [config, status] of [
			[{ mode: 'off' }, 200],
			[{ mode: 'app', pauseBackground: true }, 503],
			[{ mode: 'off' }, 200]
		] as const) {
			const request = maintenanceRequest(path, config, input);
			expect((await request.response).status).toBe(status);
			expect(request.get).toHaveBeenCalledWith('maintenance', 'text');
		}
	});

	it('keeps maintenance enabled after an announced resumption time passes', async () => {
		const config = { mode: 'all', resumeAt: '2020-12-04T02:00:00+09:00' };
		const result = await maintenanceRequest('/en/subscriptions', config).response;
		expect(result.status).toBe(503);
		expect(result.headers.get('retry-after')).toBe('300');
		expect(await result.text()).not.toContain('Expected resumption');
	});
});
