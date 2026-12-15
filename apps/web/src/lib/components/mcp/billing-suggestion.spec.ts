import { expect, it } from 'vitest';
import { suggestBilling } from './billing-suggestion';

it('never treats an actual payment today as the upcoming charge', () => {
	expect(suggestBilling('2026-12-05', '2026-12-05', 'monthly', '')).toEqual({
		day: '5',
		date: '2027-01-05',
		stale: false
	});
	expect(suggestBilling('2026-09-05', '2026-12-05', 'quarterly', '')?.date).toBe('2026-12-05');
	expect(suggestBilling('2026-12-06', '2026-12-05', 'monthly', '')).toBeNull();
	expect(suggestBilling('2026-11-06', '2026-12-05', '', '')).toBeNull();
});

it('waits for an explicit month-end rule and uses calendar clamping', () => {
	const next = (day: string) => suggestBilling('2026-11-30', '2026-12-15', 'monthly', day)?.date;
	expect(next('')).toBeUndefined();
	expect(next('30')).toBe('2026-12-30');
	expect(next('31')).toBe('2026-12-31');
	expect(next('last_day')).toBe('2026-12-31');
	expect(suggestBilling('2024-02-29', '2025-01-01', 'yearly', '29')?.date).toBe('2025-02-28');
});

it('warns only after the first expected renewal, respecting the selected rule', () => {
	const check = (today: string, day: string) =>
		suggestBilling('2026-11-30', today, 'monthly', day)?.stale;
	expect(check('2026-12-30', '30')).toBe(false);
	expect(check('2026-12-31', '30')).toBe(true);
	expect(check('2026-12-31', 'last_day')).toBe(false);
	expect(suggestBilling('2026-06-18', '2026-12-15', 'monthly', '')?.stale).toBe(true);
	expect(suggestBilling('2026-06-18', '2026-12-15', 'yearly', '')?.stale).toBe(false);
});
