/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/// <reference types="@sveltejs/kit" />

import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `cache-${version}`;
const ASSETS = [...build, ...files];
const DEFAULT_PUSH_PATH = '/ja/subscriptions';

sw.addEventListener('install', (event) => {
	const addAssets = async () => {
		const cache = await caches.open(CACHE);
		await Promise.all(
			ASSETS.map(async (asset) => {
				try {
					await cache.add(asset);
				} catch (error) {
					console.warn('[service-worker] failed to cache asset', asset, error);
				}
			})
		);
	};

	event.waitUntil(addAssets());
});

sw.addEventListener('activate', (event) => {
	const clearOldCaches = async () => {
		const keys = await caches.keys();
		await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
	};

	event.waitUntil(clearOldCaches());
});

sw.addEventListener('fetch', (event) => {
	if (event.request.method !== 'GET') return;

	const respond = async () => {
		const url = new URL(event.request.url);
		const cache = await caches.open(CACHE);

		if (ASSETS.includes(url.pathname)) {
			const cached = await cache.match(url.pathname);
			if (cached) return cached;
		}

		try {
			const response = await fetch(event.request);
			if (!(response instanceof Response)) {
				throw new Error('Invalid response');
			}
			const cacheControl = response.headers.get('Cache-Control') ?? '';
			if (
				response.status === 200 &&
				!cacheControl.split(',').some((directive) => directive.trim().toLowerCase() === 'no-store')
			) {
				cache.put(event.request, response.clone());
			}
			return response;
		} catch (error) {
			const cached = await cache.match(event.request);
			if (cached) return cached;
			if (event.request.mode === 'navigate' && url.origin === sw.location.origin) {
				const fallback = await cache.match('/offline.html');
				if (fallback) return fallback;
			}
			throw error;
		}
	};

	event.respondWith(respond());
});

sw.addEventListener('push', (event) => {
	let payload: Record<string, unknown> = {};
	try {
		payload = event.data ? (event.data.json() as Record<string, unknown>) : {};
	} catch {
		payload = {};
	}
	const title = typeof payload.title === 'string' ? payload.title : 'SubTrack';
	const options: NotificationOptions = {
		body: typeof payload.body === 'string' ? payload.body : undefined,
		icon: '/images/SubTrack_logo_192.png',
		badge: '/images/SubTrack_notification_badge_96.png',
		tag: typeof payload.tag === 'string' ? payload.tag : undefined,
		data:
			typeof payload.data === 'object' && payload.data ? payload.data : { url: '/ja/subscriptions' }
	};

	event.waitUntil(sw.registration.showNotification(title, options));
});

function safeNotificationDestination(raw: unknown): URL {
	const fallback = new URL(DEFAULT_PUSH_PATH, sw.location.origin);
	if (typeof raw !== 'string') return fallback;
	try {
		const target = new URL(raw, sw.location.origin);
		if (target.origin !== sw.location.origin || target.username || target.password) return fallback;
		const route = target.pathname.replace(/^\/(ja|en)(?=\/)/, '');
		if (
			route === '/subscriptions' &&
			!target.hash &&
			(!target.search || /^\?subscription=[1-9]\d*$/.test(target.search))
		)
			return target;
		if (
			route === '/me/settings' &&
			!target.search &&
			/^#push-test=[a-f0-9-]{36}$/i.test(target.hash)
		)
			return target;
		return fallback;
	} catch {
		return fallback;
	}
}

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const rawUrl = (event.notification.data as { url?: unknown } | undefined)?.url;
	const target = safeNotificationDestination(rawUrl);
	const targetUrl = target.href;
	const targetPath = target.pathname;
	const targetPathWithSearch = `${target.pathname}${target.search}${target.hash}`;

	event.waitUntil(
		sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
			for (const client of clients) {
				if ('focus' in client) {
					const clientUrl = new URL(client.url);
					if (clientUrl.origin === target.origin && clientUrl.pathname === targetPath) {
						if (
							'navigate' in client &&
							`${clientUrl.pathname}${clientUrl.search}${clientUrl.hash}` !== targetPathWithSearch
						) {
							return client.navigate(targetUrl).then((navigatedClient) => {
								return navigatedClient?.focus() ?? client.focus();
							});
						}
						return client.focus();
					}
				}
			}
			return sw.clients.openWindow(targetUrl);
		})
	);
});
