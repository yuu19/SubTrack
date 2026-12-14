import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ImportReview from './ImportReview.svelte';

afterEach(() => vi.unstubAllGlobals());

it('requires an explicit day, keeps edits after a conflict and submits only selected rows', async () => {
	const request = vi
		.fn(async (_url: string, _options: RequestInit) => new Response(null, { status: 204 }))
		.mockResolvedValueOnce(
			Response.json({ issues: [{ id: 2, status: 'possible_duplicate' }] }, { status: 422 })
		);
	vi.stubGlobal('fetch', request);
	render(ImportReview, {
		ja: true,
		endpoint: '/review',
		today: '2026-01-01',
		candidates: [
			{ id: 1, serviceName: 'Skipped' },
			{ id: 2, serviceName: 'Fixture', currency: 'JPY', cycle: 'monthly', amount: 500 }
		]
	});
	const submit = page.getByRole('button');
	await expect.element(submit).toBeDisabled();
	await page.getByRole('checkbox', { name: 'Fixture' }).click();
	const group = page.getByRole('group', { name: 'Fixture' });
	await group.getByLabelText('次回請求予定日').fill('2027-01-31');
	await submit.click();
	expect(request).not.toHaveBeenCalled();
	await group.getByRole('combobox', { name: '請求日' }).selectOptions('last_day');
	await submit.click();
	await expect.element(page.getByRole('alert')).toHaveTextContent('重複');
	await group.getByLabelText('サービス名').fill('Edited');
	await submit.click();
	await expect.element(page.getByRole('status')).toHaveTextContent('承認しました');
	expect(JSON.parse(String(request.mock.calls[1][1].body))).toEqual({
		candidates: [
			{
				id: 2,
				input: {
					serviceName: 'Edited',
					planName: null,
					amount: 500,
					currency: 'JPY',
					cycle: 'monthly',
					billingDay: 'last_day',
					nextBillingDate: '2027-01-31',
					firstPaymentDate: null
				}
			}
		]
	});
});
