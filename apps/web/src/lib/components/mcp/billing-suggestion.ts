import {
	getNextBillingDate,
	isBillingCycle,
	matchesBillingDay,
	toBillingSchedule
} from '@subtrack/domain/billing-dates';
import { addCalendarDays, isValidDateString } from '@subtrack/domain/time-zone';

export function suggestBilling(
	last: string | null | undefined,
	today: string,
	cycle: string,
	rule: string
) {
	if (!last || !isValidDateString(last) || last > today || !isBillingCycle(cycle)) return null;
	// A short month may have capped a later fixed day. Ask before choosing a rule.
	if (!rule && matchesBillingDay(last, 'last_day')) return null;
	const day = rule || last.slice(-2).replace(/^0/, '');
	const schedule = toBillingSchedule({
		firstScheduledBillingDate: last,
		cycle,
		billingDay: day === 'last_day' ? null : Number(day)
	});
	const date = getNextBillingDate(schedule, last === today ? addCalendarDays(last, 1) : today);
	return date && date > last ? { day, date } : null;
}
