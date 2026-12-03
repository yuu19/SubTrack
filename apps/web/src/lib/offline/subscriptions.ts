import { deserialize } from '$app/forms';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { computeScheduledBilling } from '@subtrack/domain/billing-dates';
import {
	defaultSubscriptionColor,
	getFallbackSubscriptionColor,
	resolveSubscriptionColor,
	type SubscriptionColor
} from '@subtrack/domain/subscription-colors';
import {
	defaultSubscriptionIconType,
	defaultSubscriptionIconValue,
	resolveSubscriptionIconType,
	resolveSubscriptionIconValue,
	type SubscriptionIconType
} from '@subtrack/domain/subscription-icons';
import {
	CANCELLATION_METHODS,
	DEFAULT_SUBSCRIPTION_CURRENCY,
	SUPPORTED_CURRENCIES,
	type CancellationMethod,
	type SubscriptionCurrency,
	type TrackedSubscriptionStatus
} from '@subtrack/domain/constant';

const DB_NAME = 'dishpage-offline';
const DB_VERSION = 2;
const SUBSCRIPTIONS_STORE = 'subscriptions';
const PENDING_STORE = 'subscription_pending';

export type SubscriptionPayload = {
	serviceName: string;
	serviceTemplateId?: string | null;
	planName?: string | null;
	serviceUrl?: string | null;
	priceEditedByUser?: boolean;
	categoryId?: number | null;
	paymentMethodId?: number | null;
	color: SubscriptionColor;
	iconType: SubscriptionIconType;
	iconValue: string;
	cycle: string;
	amount: number;
	currency: SubscriptionCurrency;
	firstPaymentDate: string | null;
	firstScheduledBillingDate: string;
	billingDay: number | null;
	notifyDaysBefore: number;
	cancellationUrl?: string | null;
	cancellationMethod?: CancellationMethod | null;
	cancellationMemo?: string | null;
	cancellationDeadlineMemo?: string | null;
	tags: string[];
};

export type SubscriptionRecord = {
	id: number | string;
	userId?: string | null;
	serviceName: string;
	serviceTemplateId?: string | null;
	planName?: string | null;
	serviceUrl?: string | null;
	priceEditedByUser?: boolean;
	categoryId?: number | null;
	paymentMethodId?: number | null;
	status?: TrackedSubscriptionStatus;
	color: SubscriptionColor;
	iconType: SubscriptionIconType;
	iconValue: string;
	cycle: string;
	amount: number;
	currency?: SubscriptionCurrency | string | null;
	firstPaymentDate: string | null;
	firstScheduledBillingDate: string;
	billingDay: number | null;
	nextBillingAt: string;
	daysUntilNextBilling: number;
	notifyDaysBefore: number;
	canceledAt?: Date | string | number | null;
	cancellationUrl?: string | null;
	cancellationMethod?: CancellationMethod | null;
	cancellationMemo?: string | null;
	cancellationDeadlineMemo?: string | null;
	tags: string[];
	createdAt?: Date | string | number | null;
	updatedAt?: Date | string | number | null;
	lastNotifiedAt?: Date | string | number | null;
	_pending?: boolean;
	_clientId?: string;
};

type PendingAction = {
	key?: number;
	action: 'add' | 'update';
	clientId: string | number;
	payload: SubscriptionPayload;
	createdAt: number;
};

interface OfflineDb extends DBSchema {
	subscriptions: {
		key: number | string;
		value: SubscriptionRecord;
	};
	subscription_pending: {
		key: number;
		value: PendingAction;
	};
}

let dbPromise: Promise<IDBPDatabase<OfflineDb>> | null = null;

const getDb = () => {
	if (!dbPromise) {
		dbPromise = openDB<OfflineDb>(DB_NAME, DB_VERSION, {
			async upgrade(db, oldVersion, _newVersion, transaction) {
				if (oldVersion === 1) {
					const pendingStore = transaction.objectStore(PENDING_STORE);
					for (const action of await pendingStore.getAll()) {
						await pendingStore.put({
							...action,
							payload: {
								...action.payload,
								firstScheduledBillingDate: action.payload.firstPaymentDate?.slice(0, 10) ?? '',
								billingDay: Number(action.payload.firstPaymentDate?.slice(8, 10))
							}
						});
					}
					const subscriptionStore = transaction.objectStore(SUBSCRIPTIONS_STORE);
					for (const record of await subscriptionStore.getAll()) {
						await subscriptionStore.put({
							...record,
							firstScheduledBillingDate: record.firstPaymentDate?.slice(0, 10) ?? '',
							billingDay: Number(record.firstPaymentDate?.slice(8, 10))
						});
					}
				}
				if (!db.objectStoreNames.contains(SUBSCRIPTIONS_STORE)) {
					db.createObjectStore(SUBSCRIPTIONS_STORE, { keyPath: 'id' });
				}
				if (!db.objectStoreNames.contains(PENDING_STORE)) {
					db.createObjectStore(PENDING_STORE, { keyPath: 'key', autoIncrement: true });
				}
			}
		});
	}

	return dbPromise;
};

// Callers must use the account setting, not the browser's time zone.
type BillingOptions = { timeZone: string; now?: Date };

const toNumber = (value: FormDataEntryValue | null, fallback = 0) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
};

const toOptionalId = (value: FormDataEntryValue | null) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const resolveCurrency = (value: FormDataEntryValue | string | null | undefined) =>
	SUPPORTED_CURRENCIES.includes(value as SubscriptionCurrency)
		? (value as SubscriptionCurrency)
		: DEFAULT_SUBSCRIPTION_CURRENCY;

const createClientId = () => {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return `local-${crypto.randomUUID()}`;
	}
	return `local-${Math.random().toString(36).slice(2, 10)}`;
};

const normalizeOptionalText = (value: FormDataEntryValue | null) => {
	const trimmed = `${value ?? ''}`.trim();
	return trimmed.length > 0 ? trimmed : null;
};

const normalizeCancellationMethod = (value: FormDataEntryValue | null) => {
	const normalized = `${value ?? ''}`;
	return CANCELLATION_METHODS.includes(normalized as CancellationMethod)
		? (normalized as CancellationMethod)
		: null;
};

const toBoolean = (value: FormDataEntryValue | null) => {
	const normalized = `${value ?? ''}`;
	return normalized === 'true' || normalized === '1' || normalized === 'on';
};

const toTimestamp = (value: Date | string | number | null | undefined) => {
	if (!value) return 0;
	if (value instanceof Date) return value.getTime();
	const timestamp = new Date(value).getTime();
	return Number.isFinite(timestamp) ? timestamp : 0;
};

const normalizeSubscription = (
	subscription: SubscriptionRecord,
	options: BillingOptions
): SubscriptionRecord => {
	const normalizedSubscription: SubscriptionRecord = {
		...subscription,
		status: subscription.status ?? 'active',
		iconType: resolveSubscriptionIconType(subscription.iconType, defaultSubscriptionIconType),
		iconValue: resolveSubscriptionIconValue(subscription.iconValue, defaultSubscriptionIconValue)
	};

	return {
		...normalizedSubscription,
		...computeScheduledBilling(subscription, options)
	};
};

const sortSubscriptions = (subscriptions: SubscriptionRecord[]) => {
	return [...subscriptions].sort((a, b) => {
		const aTime = toTimestamp(a.createdAt ?? a.updatedAt ?? 0);
		const bTime = toTimestamp(b.createdAt ?? b.updatedAt ?? 0);
		return bTime - aTime;
	});
};

export const payloadFromFormData = (formData: FormData): SubscriptionPayload => {
	return {
		serviceName: `${formData.get('text') ?? ''}`,
		serviceTemplateId: normalizeOptionalText(formData.get('serviceTemplateId')),
		planName: normalizeOptionalText(formData.get('planName')),
		serviceUrl: normalizeOptionalText(formData.get('serviceUrl')),
		priceEditedByUser: toBoolean(formData.get('priceEditedByUser')),
		categoryId: toOptionalId(formData.get('categoryId')),
		paymentMethodId: toOptionalId(formData.get('paymentMethodId')),
		color: resolveSubscriptionColor(formData.get('color'), defaultSubscriptionColor),
		iconType: resolveSubscriptionIconType(formData.get('iconType'), defaultSubscriptionIconType),
		iconValue: resolveSubscriptionIconValue(
			formData.get('iconValue'),
			defaultSubscriptionIconValue
		),
		cycle: `${formData.get('select') ?? ''}`,
		amount: toNumber(formData.get('number'), 0),
		currency: resolveCurrency(formData.get('currency')),
		firstPaymentDate: normalizeOptionalText(formData.get('firstPaymentDate')),
		firstScheduledBillingDate: String(formData.get('datepicker') ?? ''),
		billingDay:
			formData.get('billingDay') === 'last_day' ? null : Number(formData.get('billingDay')),
		notifyDaysBefore: toNumber(formData.get('notifyDaysBefore'), 1),
		cancellationUrl: normalizeOptionalText(formData.get('cancellationUrl')),
		cancellationMethod: normalizeCancellationMethod(formData.get('cancellationMethod')),
		cancellationMemo: normalizeOptionalText(formData.get('cancellationMemo')),
		cancellationDeadlineMemo: normalizeOptionalText(formData.get('cancellationDeadlineMemo')),
		tags: []
	};
};

export const getCachedSubscriptions = async (
	options: BillingOptions
): Promise<SubscriptionRecord[]> => {
	const db = await getDb();
	const stored = await db.getAll(SUBSCRIPTIONS_STORE);
	return sortSubscriptions(
		stored.map((subscription) => normalizeSubscription(subscription, options))
	);
};

async function writeServerSubscriptions(
	subscriptions: SubscriptionRecord[],
	syncedAction?: PendingAction
) {
	const db = await getDb();
	const tx = db.transaction([SUBSCRIPTIONS_STORE, PENDING_STORE], 'readwrite');
	const records = tx.objectStore(SUBSCRIPTIONS_STORE);
	const existing = await records.getAll();

	await records.clear();
	for (const item of subscriptions) {
		await records.put({ ...item, _pending: false, _clientId: undefined });
	}
	for (const item of existing) {
		if (item._pending && item.id !== syncedAction?.clientId) await records.put(item);
	}
	if (syncedAction?.key !== undefined) {
		await tx.objectStore(PENDING_STORE).delete(syncedAction.key);
	}
	await tx.done;
}

export const replaceSubscriptionsFromServer = async (
	subscriptions: SubscriptionRecord[],
	options: BillingOptions
): Promise<SubscriptionRecord[]> => {
	await writeServerSubscriptions(subscriptions);
	return getCachedSubscriptions(options);
};

export const addPendingSubscription = async (
	payload: SubscriptionPayload,
	options: BillingOptions
): Promise<SubscriptionRecord[]> => {
	const db = await getDb();
	const clientId = createClientId();
	const { nextBillingAt, daysUntilNextBilling } = computeScheduledBilling(payload, options);
	const existing = await db.getAll(SUBSCRIPTIONS_STORE);
	const now = new Date();
	const record: SubscriptionRecord = {
		id: clientId,
		_clientId: clientId,
		_pending: true,
		serviceName: payload.serviceName,
		serviceTemplateId: payload.serviceTemplateId ?? null,
		planName: payload.planName ?? null,
		serviceUrl: payload.serviceUrl ?? null,
		priceEditedByUser: Boolean(payload.priceEditedByUser),
		categoryId: payload.categoryId ?? null,
		paymentMethodId: payload.paymentMethodId ?? null,
		status: 'active',
		color: getFallbackSubscriptionColor(existing.length),
		iconType: payload.iconType,
		iconValue: payload.iconValue,
		cycle: payload.cycle,
		amount: payload.amount,
		currency: payload.currency,
		firstPaymentDate: payload.firstPaymentDate,
		firstScheduledBillingDate: payload.firstScheduledBillingDate,
		billingDay: payload.billingDay,
		nextBillingAt,
		daysUntilNextBilling,
		notifyDaysBefore: payload.notifyDaysBefore,
		cancellationUrl: payload.cancellationUrl ?? null,
		cancellationMethod: payload.cancellationMethod ?? null,
		cancellationMemo: payload.cancellationMemo ?? null,
		cancellationDeadlineMemo: payload.cancellationDeadlineMemo ?? null,
		tags: [],
		createdAt: now,
		updatedAt: now
	};

	const tx = db.transaction([SUBSCRIPTIONS_STORE, PENDING_STORE] as const, 'readwrite');
	await tx.objectStore(SUBSCRIPTIONS_STORE).put(record);
	await tx.objectStore(PENDING_STORE).add({
		action: 'add',
		clientId,
		payload,
		createdAt: Date.now()
	});
	await tx.done;
	return getCachedSubscriptions(options);
};

export async function queueSubscriptionUpdate(
	id: number,
	payload: SubscriptionPayload,
	options: BillingOptions
) {
	const db = await getDb();
	const tx = db.transaction([SUBSCRIPTIONS_STORE, PENDING_STORE], 'readwrite');
	const records = tx.objectStore(SUBSCRIPTIONS_STORE);
	const record = await records.get(id);
	if (!record || record._pending)
		throw new Error('Subscription is unavailable for offline editing');
	await records.put({ ...record, ...payload, color: record.color, _pending: true });
	await tx
		.objectStore(PENDING_STORE)
		.add({ action: 'update', clientId: id, payload, createdAt: Date.now() });
	await tx.done;
	return getCachedSubscriptions(options);
}

export type SyncResult = {
	subscriptions: SubscriptionRecord[];
	synced: number;
	failed: number;
};

const buildFormData = (payload: SubscriptionPayload) => {
	const formData = new FormData();
	formData.set('text', payload.serviceName);
	formData.set('serviceTemplateId', payload.serviceTemplateId ?? '');
	formData.set('planName', payload.planName ?? '');
	formData.set('serviceUrl', payload.serviceUrl ?? '');
	formData.set('priceEditedByUser', payload.priceEditedByUser ? 'true' : 'false');
	formData.set('categoryId', payload.categoryId ? `${payload.categoryId}` : '');
	formData.set('paymentMethodId', payload.paymentMethodId ? `${payload.paymentMethodId}` : '');
	formData.set('color', payload.color);
	formData.set('iconType', payload.iconType);
	formData.set('iconValue', payload.iconValue);
	formData.set('select', payload.cycle);
	formData.set('number', `${payload.amount}`);
	formData.set('currency', resolveCurrency(payload.currency));
	formData.set('datepicker', payload.firstScheduledBillingDate);
	formData.set('firstPaymentDate', payload.firstPaymentDate ?? '');
	formData.set('billingDay', String(payload.billingDay ?? 'last_day'));
	formData.set('notifyDaysBefore', `${payload.notifyDaysBefore ?? 1}`);
	formData.set('cancellationUrl', payload.cancellationUrl ?? '');
	formData.set('cancellationMethod', payload.cancellationMethod ?? '');
	formData.set('cancellationMemo', payload.cancellationMemo ?? '');
	formData.set('cancellationDeadlineMemo', payload.cancellationDeadlineMemo ?? '');
	return formData;
};

export const syncPendingSubscriptions = async (
	endpoint: string,
	options: BillingOptions
): Promise<SyncResult> => {
	const db = await getDb();
	const pending = await db.getAll(PENDING_STORE);
	let synced = 0;
	let failed = 0;

	for (const item of pending) {
		const formData = buildFormData(item.payload);
		const target = item.action === 'update' ? endpoint.replace(/create$/, 'update') : endpoint;
		if (item.action === 'update') formData.set('id', String(item.clientId));

		try {
			const response = await fetch(target, {
				method: 'POST',
				body: formData,
				headers: {
					accept: 'application/json',
					'x-sveltekit-action': 'true'
				},
				credentials: 'same-origin'
			});

			if (!response.ok) {
				failed += 1;
				continue;
			}

			const result = deserialize<{ subscriptions: SubscriptionRecord[] }, undefined>(
				await response.text()
			);
			if (result.type !== 'success' || !Array.isArray(result.data?.subscriptions)) {
				failed += 1;
				continue;
			}

			await writeServerSubscriptions(result.data.subscriptions, item);
			synced += 1;
		} catch (error) {
			console.error('Failed to sync queued subscription', error);
			failed += 1;
		}
	}

	const subscriptions = await getCachedSubscriptions(options);
	return { subscriptions, synced, failed };
};
