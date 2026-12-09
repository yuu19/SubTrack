import { dev } from '$app/environment';
import { base } from '$app/paths';

const api = `${base}/api/push-subscriptions`;

export class PushRequestError extends Error {
	constructor(public readonly status: number) {
		super('Push request failed');
	}
}

export type Device = {
	id: number;
	platform: 'apple' | 'android' | 'other';
	registeredAt: string;
};

export type DeviceStatus = { currentDeviceId: number | null; devices: Device[] };

export async function pushRequest<T = unknown>(
	path: string,
	body: Record<string, unknown>,
	method = 'POST'
): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8000);
	try {
		const response = await fetch(path, {
			method,
			cache: 'no-store',
			credentials: 'same-origin',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal: controller.signal
		});
		if (!response.ok) throw new PushRequestError(response.status);
		return (await response.json()) as T;
	} finally {
		clearTimeout(timeout);
	}
}

export function readDeviceStatus(expectedUserId: string, current: PushSubscription | null) {
	const { endpoint, keys } = current?.toJSON() ?? {};
	return pushRequest<DeviceStatus>(`${api}/status`, { expectedUserId, endpoint, keys });
}

export function registerDevice(expectedUserId: string, current: PushSubscription) {
	return pushRequest<{ deviceId: number }>(api, { ...current.toJSON(), expectedUserId });
}

export function removeDevice(
	expectedUserId: string,
	selector: { endpoint: string } | { deviceId: number }
) {
	return pushRequest(api, { ...selector, expectedUserId }, 'DELETE');
}

export function withTimeout<T>(promise: Promise<T>, ms = 5000): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error('Push setup timed out')), ms);
		})
	]).finally(() => clearTimeout(timer));
}

export async function pushRegistration(
	prepare = false
): Promise<ServiceWorkerRegistration | undefined> {
	if (!('serviceWorker' in navigator)) return undefined;
	const existing = await withTimeout(navigator.serviceWorker.getRegistration());
	if (existing?.active || (!prepare && !existing)) return existing;
	const registration =
		existing ??
		(await withTimeout(
			navigator.serviceWorker.register(`${base}/service-worker.js`, {
				type: dev ? 'module' : 'classic'
			})
		));
	return registration.active ? registration : withTimeout(navigator.serviceWorker.ready);
}

export async function readBrowserSubscription(registration?: ServiceWorkerRegistration) {
	if (!registration) return null;
	if (!registration.pushManager) {
		if ('PushManager' in window) throw new Error('Cannot inspect this device’s subscription');
		return null;
	}
	return withTimeout(registration.pushManager.getSubscription());
}

export async function unsubscribeDevice(
	current: PushSubscription,
	registration: ServiceWorkerRegistration
) {
	if (
		!(await withTimeout(current.unsubscribe())) &&
		(await withTimeout(registration.pushManager.getSubscription()))?.endpoint === current.endpoint
	) {
		throw new Error('Browser could not remove its subscription');
	}
}

export async function detachDeviceBeforeSignOut(userId: string): Promise<void> {
	// Start before cookie revocation. If either side removes the endpoint, the old
	// account cannot deliver to it; the scheduler also prunes invalid endpoints.
	const registration = await pushRegistration();
	const current = await readBrowserSubscription(registration);
	if (!current || !registration) return;
	await Promise.any([
		removeDevice(userId, { endpoint: current.endpoint }),
		unsubscribeDevice(current, registration)
	]);
}

export function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
	const padded = value
		.padEnd(Math.ceil(value.length / 4) * 4, '=')
		.replace(/-/g, '+')
		.replace(/_/g, '/');
	return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

const previousAccountKey = 'subtrack:push-device-account';
let reconciliation: Promise<void> | undefined;

export function reconcileBrowserAccount(currentUserId: string) {
	const previous = reconciliation ?? Promise.resolve();
	reconciliation = previous
		.catch(() => undefined)
		.then(async () => {
			let remembered: string | null;
			try {
				remembered = localStorage.getItem(previousAccountKey);
			} catch {
				return;
			}
			if (remembered && remembered !== currentUserId) {
				const registration = await pushRegistration();
				const device = await readBrowserSubscription(registration);
				if (device && registration) await unsubscribeDevice(device, registration);
			}
			try {
				localStorage.setItem(previousAccountKey, currentUserId);
			} catch {
				// In private browsing the browser's storage may be unavailable.
			}
		});
	return reconciliation;
}

export function waitForAccountReconciliation(currentUserId: string) {
	return (
		reconciliation?.catch(() => reconcileBrowserAccount(currentUserId)) ??
		reconcileBrowserAccount(currentUserId)
	);
}
