import { isHttpError, type RequestEvent } from '@sveltejs/kit';
import { fail, superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import type { Actions, PageServerLoad } from './$types';
import { loadFromApi, webRpc } from '$lib/server/api';
import { createSubscriptionSchema } from '@subtrack/schemas/formSchema';
import {
	subscriptionIdSchema,
	subscriptionWriteSchema
} from '@subtrack/schemas/subscription-command';
import { defaultSubscriptionColor } from '@subtrack/domain/subscription-colors';
import { DEFAULT_SUBSCRIPTION_CURRENCY } from '@subtrack/domain/constant';
import { resolveRequestLocale, subscriptionActionCopy } from '@subtrack/domain/i18n-copy';

export const load = (async (event) => {
	const locale = resolveRequestLocale(event.request, event.cookies);
	const [form, data] = await Promise.all([
		superValidate(zod4(createSubscriptionSchema(locale))),
		loadFromApi(webRpc(event).subscriptions.$get())
	]);
	form.data.select ||= 'monthly';
	form.data.color = defaultSubscriptionColor;
	form.data.notifyDaysBefore = data.defaultNotifyDaysBefore;
	form.data.currency = DEFAULT_SUBSCRIPTION_CURRENCY;
	form.data.categoryId = null;
	form.data.paymentMethodId = null;
	return { ...data, form };
}) satisfies PageServerLoad;

const actionCopy = (event: RequestEvent) =>
	subscriptionActionCopy[resolveRequestLocale(event.request, event.cookies)];

type Copy = ReturnType<typeof actionCopy>;
type FailureMessage = keyof Copy;

function messageFor(copy: Copy, code: string, fallback: FailureMessage) {
	return Object.hasOwn(copy, code) ? copy[code as FailureMessage] : copy[fallback];
}

const getId = (formData: FormData) => subscriptionIdSchema.safeParse(Number(formData.get('id')));

const formCommand = (data: Awaited<ReturnType<typeof validateForm>>['data']) =>
	subscriptionWriteSchema.safeParse({
		serviceName: data.text,
		amount: data.number,
		cycle: data.select,
		currency: data.currency,
		firstPaymentDate: data.firstPaymentDate || null,
		firstScheduledBillingDate: data.datepicker,
		billingDay: data.billingDay === 'last_day' ? null : Number(data.billingDay),
		categoryId: data.categoryId,
		paymentMethodId: data.paymentMethodId,
		serviceTemplateId: data.serviceTemplateId,
		planName: data.planName,
		serviceUrl: data.serviceUrl,
		priceEditedByUser: data.priceEditedByUser,
		iconType: data.iconType,
		iconValue: data.iconValue,
		notifyDaysBefore: data.notifyDaysBefore,
		cancellationUrl: data.cancellationUrl,
		cancellationMethod: data.cancellationMethod || null,
		cancellationMemo: data.cancellationMemo,
		cancellationDeadlineMemo: data.cancellationDeadlineMemo
	});

const validateForm = (event: RequestEvent, data: FormData) =>
	superValidate(
		data,
		zod4(createSubscriptionSchema(resolveRequestLocale(event.request, event.cookies)))
	);

function isApiServerError(error: unknown): error is { status: number } {
	return isHttpError(error) && error.status >= 500;
}

type IdAction = 'cancel' | 'reactivate' | 'delete';

const fallbackFor = {
	cancel: 'cancelFailed',
	reactivate: 'reactivateFailed',
	delete: 'deleteFailed'
} as const;

const idAction = (action: IdAction) => async (event: RequestEvent) => {
	const copy = actionCopy(event);
	const id = getId(await event.request.formData());
	if (!id.success) return fail(400, { error: copy.invalidSubscriptionId });
	try {
		const result = await loadFromApi(
			webRpc(event).subscriptions[action].$post({ json: { id: id.data } })
		);
		if (!result.ok)
			return fail(result.status, {
				error: messageFor(copy, result.errorCode, fallbackFor[action])
			});
		return { subscriptions: result.subscriptions };
	} catch (error) {
		if (!isApiServerError(error)) throw error;
		return fail(error.status, { error: copy[fallbackFor[action]] });
	}
};

export const actions = {
	create: async (event) => {
		const copy = actionCopy(event);
		const form = await validateForm(event, await event.request.formData());
		if (!form.valid) return fail(400, { form });
		const command = formCommand(form.data);
		if (!command.success) return fail(400, { form, error: copy.saveFailed });
		try {
			const result = await loadFromApi(
				webRpc(event).subscriptions.create.$post({ json: command.data })
			);
			if (!result.ok) {
				return fail(result.status, {
					form,
					error: messageFor(copy, result.errorCode, 'saveFailed')
				});
			}
			form.message = { type: 'success', text: copy.subscriptionSaved };
			return { form, subscriptions: result.subscriptions };
		} catch (error) {
			if (!isApiServerError(error)) throw error;
			return fail(error.status, { form, error: copy.saveFailed });
		}
	},
	update: async (event) => {
		const copy = actionCopy(event);
		const formData = await event.request.formData();
		const form = await validateForm(event, formData);
		if (!form.valid) return fail(400, { form });
		const id = getId(formData);
		if (!id.success) return fail(400, { form, error: copy.invalidSubscriptionId });
		const command = formCommand(form.data);
		if (!command.success) return fail(400, { form, error: copy.updateFailed });
		try {
			const result = await loadFromApi(
				webRpc(event).subscriptions.update.$post({
					json: { id: id.data, subscription: command.data }
				})
			);
			if (!result.ok) {
				return fail(result.status, {
					form,
					error: messageFor(copy, result.errorCode, 'updateFailed')
				});
			}
			return { form, subscriptions: result.subscriptions };
		} catch (error) {
			if (!isApiServerError(error)) throw error;
			return fail(error.status, { form, error: copy.updateFailed });
		}
	},
	cancel: idAction('cancel'),
	reactivate: idAction('reactivate'),
	delete: idAction('delete')
} satisfies Actions;
