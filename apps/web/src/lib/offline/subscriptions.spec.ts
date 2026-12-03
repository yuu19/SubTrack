import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { stores, db } = vi.hoisted(() => {
	const stores = new Map<string, Map<string | number, Record<string, unknown>>>([
		['subscriptions', new Map()],
		['subscription_pending', new Map()]
	]);
	const objectStore = (name: string) => ({
		clear: async () => stores.get(name)!.clear(),
		getAll: async () => [...stores.get(name)!.values()].map((value) => structuredClone(value)),
		delete: async (id: number) => stores.get(name)!.delete(id),
		get: async (id: number) => structuredClone(stores.get(name)!.get(id)),
		put: async (value: Record<string, unknown>) => {
			stores.get(name)!.set(value.id as string | number, structuredClone(value));
		},
		add: async (value: Record<string, unknown>) => {
			const key = stores.get(name)!.size + 1;
			stores.get(name)!.set(key, structuredClone({ ...value, key }));
		}
	});
	const db = {
		getAll: async (name: string) =>
			[...stores.get(name)!.values()].map((value) => structuredClone(value)),
		delete: async (name: string, key: string | number) => stores.get(name)!.delete(key),
		transaction: (name: string | string[]) => ({
			store: objectStore(typeof name === 'string' ? name : name[0]),
			objectStore,
			done: Promise.resolve()
		})
	};
	return { stores, db };
});

vi.mock('idb', () => ({ openDB: vi.fn(async () => db) }));

import {
	addPendingSubscription,
	getCachedSubscriptions,
	queueSubscriptionUpdate,
	replaceSubscriptionsFromServer,
	syncPendingSubscriptions,
	type SubscriptionPayload,
	type SubscriptionRecord
} from './subscriptions';

// Use the same devalue version as SvelteKit to encode the inner action payload.
const resolveKitDependency = createRequire(
	createRequire(import.meta.url).resolve('@sveltejs/kit/package.json')
);
const { stringify, parse } = (await import(
	pathToFileURL(resolveKitDependency.resolve('devalue')).href
)) as {
	stringify: (value: unknown) => string;
	parse: (value: string) => unknown;
};

// Vitest does not start the SvelteKit runtime that supplies transport decoders.
vi.mock('$app/forms', () => ({
	deserialize(body: string) {
		const result = JSON.parse(body);
		return { ...result, data: result.data ? parse(result.data) : undefined };
	}
}));

const actionSuccess = (subscriptions?: SubscriptionRecord[]) =>
	Response.json({
		type: 'success',
		status: 200,
		data: stringify(subscriptions ? { subscriptions } : {})
	});

const createSubscription = (overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord => ({
	id: 1,
	serviceName: 'Test service',
	status: 'active',
	color: 'blue',
	iconType: 'preset',
	iconValue: 'box',
	cycle: 'monthly',
	amount: 1000,
	currency: 'JPY',
	firstPaymentDate: null,
	firstScheduledBillingDate: '2026-06-24',
	billingDay: 24,
	nextBillingAt: '2026-06-24',
	daysUntilNextBilling: 0,
	notifyDaysBefore: 3,
	tags: [],
	...overrides
});

const payload: SubscriptionPayload = {
	serviceName: 'Offline service',
	color: 'blue',
	iconType: 'preset',
	iconValue: 'box',
	cycle: 'monthly',
	amount: 1000,
	currency: 'JPY',
	firstPaymentDate: null,
	firstScheduledBillingDate: '2026-01-31',
	billingDay: 31,
	notifyDaysBefore: 3,
	tags: []
};

describe('offline billing date normalization', () => {
	beforeEach(() => {
		for (const store of stores.values()) store.clear();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('does not overwrite Tokyo account remaining days with the LA device day after server refresh', async () => {
		vi.stubEnv('TZ', 'America/Los_Angeles');
		const now = new Date('2026-06-24T00:30:00Z');
		const [tokyo] = await replaceSubscriptionsFromServer([createSubscription()], {
			timeZone: 'Asia/Tokyo',
			now
		});
		expect(tokyo).toMatchObject({ nextBillingAt: '2026-06-24', daysUntilNextBilling: 0 });
		const [losAngeles] = await getCachedSubscriptions({ timeZone: 'America/Los_Angeles', now });
		expect(losAngeles).toMatchObject({ nextBillingAt: '2026-06-24', daysUntilNextBilling: 1 });
	});

	it('recalculates cached dates without changing the cancellation status', async () => {
		const canceled = createSubscription({ id: 2, status: 'canceled', daysUntilNextBilling: 7 });
		const subscriptions = await replaceSubscriptionsFromServer([createSubscription(), canceled], {
			timeZone: 'Asia/Tokyo',
			now: new Date('2026-06-25T00:00:00Z')
		});
		expect(subscriptions.find((item) => item.id === 1)).toMatchObject({
			nextBillingAt: '2026-07-24',
			daysUntilNextBilling: 29
		});
		expect(subscriptions.find((item) => item.id === 2)).toMatchObject({
			status: 'canceled',
			nextBillingAt: '2026-07-24',
			daysUntilNextBilling: 29
		});
	});

	it.each([
		['monthly', '2026-01-31', '2026-03-01', '2026-03-31', 30],
		['quarterly', '2026-01-31', '2026-05-01', '2026-07-31', 91],
		['yearly', '2024-02-29', '2028-02-01', '2028-02-29', 28]
	] as const)(
		'restores the anchored day for %s cached billing',
		async (cycle, first, today, next, days) => {
			const [subscription] = await replaceSubscriptionsFromServer(
				[
					createSubscription({
						cycle,
						firstScheduledBillingDate: first,
						billingDay: Number(first.slice(-2))
					})
				],
				{ timeZone: 'UTC', now: new Date(`${today}T12:00:00Z`) }
			);
			expect(subscription).toMatchObject({ nextBillingAt: next, daysUntilNextBilling: days });
		}
	);

	it('counts calendar days, not elapsed hours, through a DST change', async () => {
		const [subscription] = await replaceSubscriptionsFromServer(
			[createSubscription({ firstScheduledBillingDate: '2026-03-09', billingDay: 9 })],
			{ timeZone: 'America/Los_Angeles', now: new Date('2026-03-08T08:30:00Z') }
		);
		expect(subscription).toMatchObject({ nextBillingAt: '2026-03-09', daysUntilNextBilling: 1 });
	});

	it('uses the shared recurrence for pending offline additions and keeps account zone during sync', async () => {
		vi.stubEnv('TZ', 'America/Los_Angeles');
		const options = { timeZone: 'Asia/Tokyo', now: new Date('2026-03-31T00:30:00Z') };
		const [pending] = await addPendingSubscription(payload, options);
		expect(pending).toMatchObject({
			_pending: true,
			nextBillingAt: '2026-03-31',
			daysUntilNextBilling: 0
		});
		const createdAt = new Date('2026-03-31T00:30:00Z');
		const fetchMock = vi.fn(async () =>
			actionSuccess([createSubscription({ ...payload, createdAt })])
		);
		vi.stubGlobal('fetch', fetchMock);
		const result = await syncPendingSubscriptions('/subscriptions?/create', options);
		expect(result).toMatchObject({ synced: 1, failed: 0 });
		expect(result.subscriptions).toHaveLength(1);
		expect(result.subscriptions[0]).toMatchObject({
			_pending: false,
			createdAt,
			nextBillingAt: '2026-03-31',
			daysUntilNextBilling: 0
		});
		expect(fetchMock).toHaveBeenCalledOnce();
	});
	it('queues a schedule edit and sends it to the update action on reconnect', async () => {
		const options = { timeZone: 'UTC', now: new Date('2026-06-24T00:00:00Z') };
		await replaceSubscriptionsFromServer([createSubscription()], options);
		const edit = { ...payload, firstScheduledBillingDate: '2026-07-02', billingDay: null };
		const [pending] = await queueSubscriptionUpdate(1, edit, options);
		expect(pending).toMatchObject({
			_pending: true,
			nextBillingAt: '2026-07-02',
			billingDay: null
		});
		const fetchMock = vi.fn(async (_url: string, request: RequestInit) => {
			expect((request.body as FormData).get('billingDay')).toBe('last_day');
			expect((request.body as FormData).get('id')).toBe('1');
			return actionSuccess([createSubscription(edit)]);
		});
		vi.stubGlobal('fetch', fetchMock);
		const result = await syncPendingSubscriptions('/subscriptions?/create', options);
		expect(fetchMock.mock.calls[0][0]).toBe('/subscriptions?/update');
		expect(result).toMatchObject({
			synced: 1,
			failed: 0,
			subscriptions: [{ id: 1, _pending: false, firstPaymentDate: null }]
		});
	});
	it('retains a rejected registration and syncs later valid registrations', async () => {
		const options = { timeZone: 'UTC', now: new Date('2026-07-02T00:00:00Z') };
		await addPendingSubscription({ ...payload, serviceName: 'Rejected' }, options);
		await addPendingSubscription({ ...payload, serviceName: 'Accepted' }, options);
		const send = vi
			.fn()
			.mockResolvedValueOnce(new Response(null, { status: 400 }))
			.mockResolvedValueOnce(
				actionSuccess([createSubscription({ ...payload, serviceName: 'Accepted' })])
			);
		vi.stubGlobal('fetch', send);
		const result = await syncPendingSubscriptions('/subscriptions?/create', options);
		expect(send).toHaveBeenCalledTimes(2);
		expect(result).toMatchObject({ synced: 1, failed: 1 });
		expect(result.subscriptions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ serviceName: 'Rejected', _pending: true }),
				expect.objectContaining({ serviceName: 'Accepted', _pending: false })
			])
		);
	});
	it('keeps the local record and action if the server snapshot is missing', async () => {
		const options = { timeZone: 'UTC', now: new Date('2026-07-02T00:00:00Z') };
		await addPendingSubscription(payload, options);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => actionSuccess())
		);
		const result = await syncPendingSubscriptions('/subscriptions?/create', options);
		expect(result).toMatchObject({ synced: 0, failed: 1, subscriptions: [{ _pending: true }] });
		expect(stores.get('subscription_pending')?.size).toBe(1);
	});
});
