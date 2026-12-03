import { getBillingDatesBetween, toBillingSchedule } from '@subtrack/domain/billing-dates';
import type { trackedSubscriptionTable } from '@subtrack/api/db-types';
import {
	getFallbackSubscriptionColor,
	resolveSubscriptionColor,
	type SubscriptionColor
} from '@subtrack/domain/subscription-colors';

type CalendarSubscription = Pick<
	typeof trackedSubscriptionTable.$inferSelect,
	| 'id'
	| 'serviceName'
	| 'firstScheduledBillingDate'
	| 'billingDay'
	| 'cycle'
	| 'status'
	| 'amount'
	| 'currency'
	| 'color'
	| 'iconType'
	| 'iconValue'
>;

export type CalendarEvent = {
	id: string;
	subscriptionId: number;
	title: string;
	date: string;
	amount: number;
	currency: string;
	color: SubscriptionColor;
	iconType: string | null;
	iconValue: string | null;
	description?: string | null;
};

export const buildCalendarEvents = (
	subscriptions: CalendarSubscription[],
	rangeStart: string,
	rangeEnd: string
): CalendarEvent[] => {
	const events: CalendarEvent[] = [];
	subscriptions.forEach((sub, index) => {
		if (sub.status === 'canceled') return;
		const color = resolveSubscriptionColor(sub.color, getFallbackSubscriptionColor(index));
		for (const date of getBillingDatesBetween(toBillingSchedule(sub), rangeStart, rangeEnd)) {
			events.push({
				id: `sub-${sub.id}-${date}`,
				subscriptionId: sub.id,
				title: sub.serviceName,
				date,
				amount: Number(sub.amount ?? 0),
				currency: sub.currency ?? 'JPY',
				color,
				iconType: sub.iconType,
				iconValue: sub.iconValue,
				description: ''
			});
		}
	});
	return events;
};
