import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { formatLongDate } from '$lib/locale';
import { m } from '$lib/paraglide/messages.js';
import SubscriptionDetailPanel from './SubscriptionDetailPanel.svelte';

it.each(['active', 'canceled'])('only displays future charges when active (%s)', (status) => {
	const subscription = {
		status,
		cycle: 'monthly',
		amount: 1200,
		nextBillingAt: '2099-01-31',
		daysUntilNextBilling: 27,
		canceledAt: '2026-01-15'
	};
	const { container } = render(SubscriptionDetailPanel, { locale: 'ja', subscription });
	const text = container.textContent;
	expect(text?.includes(formatLongDate(subscription.nextBillingAt, 'ja'))).toBe(
		status === 'active'
	);
	expect(text?.includes(m.subscription_due_in_days({ days: 27 }))).toBe(status === 'active');
	expect(text?.includes(formatLongDate(subscription.canceledAt, 'ja'))).toBe(status === 'canceled');
});
