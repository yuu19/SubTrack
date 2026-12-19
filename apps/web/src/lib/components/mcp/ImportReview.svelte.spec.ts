import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ImportReview from './ImportReview.svelte';

afterEach(() => vi.unstubAllGlobals());

const approve: (url: string, options: RequestInit) => Promise<Response> = async () =>
	new Response(null, { status: 204 });

it('requires an explicit day, keeps edits after a conflict and submits only selected rows', async () => {
	const request = vi
		.fn(approve)
		.mockResolvedValueOnce(
			Response.json({ issues: [{ id: 2, status: 'possible_duplicate' }] }, { status: 422 })
		);
	vi.stubGlobal('fetch', request);
	render(ImportReview, {
		ja: true,
		endpoint: '/review',
		today: '2026-01-01',
		candidates: [
			{ id: 1, fieldsToReview: ['amount'], serviceName: 'Skipped' },
			{
				id: 2,
				fieldsToReview: ['billingDay', 'nextBillingDate'],
				serviceName: 'Fixture',
				currency: 'JPY',
				cycle: 'monthly',
				amount: 500
			}
		]
	});
	const submit = page.getByRole('button', { name: /件の登録を許可/ });
	await expect.element(submit).toBeDisabled();
	await page.getByRole('checkbox', { name: 'Fixture' }).click();
	const group = page.getByRole('group', { name: 'Fixture' });
	await group.getByLabelText('次回請求予定日').fill('2027-01-31');
	await submit.click();
	expect(request).not.toHaveBeenCalled();
	await group.getByRole('combobox', { name: '請求日' }).selectOptions('last_day');
	await submit.click();
	await expect.element(page.getByRole('alert')).toHaveTextContent('重複');
	await expect.element(page.getByText('重複の可能性')).toBeVisible();
	await group.getByLabelText('料金').fill('650');
	await expect.element(page.getByText('重複の可能性')).toBeVisible();
	await page.getByRole('checkbox', { name: 'Fixture' }).click();
	await expect.element(page.getByText(/650 JPY/)).toBeVisible();
	await page.getByRole('checkbox', { name: 'Fixture' }).click();
	await group.getByLabelText('サービス名').fill('Edited');
	await expect.element(page.getByText('登録可能')).toBeVisible();
	await submit.click();
	await expect.element(page.getByRole('status')).toHaveTextContent('承認しました');
	expect(JSON.parse(String(request.mock.calls[1][1].body))).toEqual({
		candidates: [
			{
				id: 2,
				input: {
					serviceName: 'Edited',
					planName: null,
					amount: 650,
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

it('offers an estimate, preserves edits and requires renewed confirmation after changes', async () => {
	const request = vi
		.fn(approve)
		.mockResolvedValueOnce(
			Response.json(
				{ issues: [{ id: 1, status: 'needs_confirmation', fieldsToReview: ['nextBillingDate'] }] },
				{ status: 422 }
			)
		);
	vi.stubGlobal('fetch', request);
	render(ImportReview, {
		ja: false,
		endpoint: '/review',
		today: '2026-12-15',
		candidates: [
			{
				id: 1,
				serviceName: 'Test Stream',
				fieldsToReview: ['billingDay', 'nextBillingDate'],
				amount: 500,
				currency: 'JPY',
				cycle: 'monthly',
				lastPaymentDate: '2026-11-18'
			}
		]
	});
	await page.getByRole('checkbox', { name: 'Test Stream' }).click();
	await expect.element(page.getByText(/Estimate.*2026-12-18/)).toBeVisible();
	const date = page.getByLabelText('Next charge', { exact: true });
	await expect.element(date).toHaveValue('');
	await page.getByRole('button', { name: 'Fill blank fields with estimate' }).click();
	await expect.element(date).toHaveValue('2026-12-18');
	const confirm = page.getByRole('checkbox', { name: /I verified/ });
	await confirm.click();
	await date.fill('2026-12-19');
	await expect.element(confirm).not.toBeChecked();
	await expect.element(page.getByRole('status')).toHaveTextContent('Later charges');
	const submit = page.getByRole('button', { name: /Approve/ });
	await submit.click();
	expect(request).not.toHaveBeenCalled();
	await confirm.click();
	await submit.click();
	await expect.element(page.getByRole('alert')).toHaveTextContent('after the last payment');
	await submit.click();
	expect(JSON.parse(String(request.mock.calls[1][1].body))).toMatchObject({
		candidates: [
			{
				scheduleConfirmed: true,
				input: { nextBillingDate: '2026-12-19', billingDay: 18, firstPaymentDate: null }
			}
		]
	});
});

it('shows the server review flag for a future payment even with a complete schedule', async () => {
	render(ImportReview, {
		ja: true,
		endpoint: '/review',
		today: '2026-12-15',
		candidates: [
			{
				id: 1,
				serviceName: 'Future',
				amount: 300,
				currency: 'JPY',
				cycle: 'monthly',
				billingDay: 18,
				lastPaymentDate: '2026-12-16',
				nextBillingDate: '2026-12-18',
				fieldsToReview: ['lastPaymentDate']
			}
		]
	});
	await expect.element(page.getByText('要確認', { exact: true })).toBeVisible();
	await page.getByRole('checkbox', { name: 'Future' }).click();
	await expect.element(page.getByText(/未来の支払日/)).toBeVisible();
});

it('keeps confirmations separate and submits the selected month-end rule', async () => {
	const request = vi.fn(approve);
	vi.stubGlobal('fetch', request);
	const base = {
		amount: 500,
		currency: 'JPY',
		cycle: 'monthly',
		fieldsToReview: ['billingDay', 'nextBillingDate']
	};
	render(ImportReview, {
		ja: false,
		endpoint: '/review',
		today: '2026-12-15',
		candidates: [
			{ ...base, id: 1, serviceName: 'Month fixture', lastPaymentDate: '2026-11-30' },
			{ ...base, id: 2, serviceName: 'Older fixture', lastPaymentDate: '2026-06-18' }
		]
	});
	for (const name of ['Month fixture', 'Older fixture'])
		await page.getByRole('checkbox', { name }).click();
	const month = page.getByRole('group', { name: 'Month fixture' });
	const old = page.getByRole('group', { name: 'Older fixture' });
	await expect.element(old.getByText(/still active/)).toBeVisible();
	await old.getByRole('button').click();
	const confirmed = old.getByRole('checkbox');
	await confirmed.click();
	await expect.element(month.getByText(/Choose a fixed billing day/)).toBeVisible();
	await month.getByRole('combobox', { name: 'Billing day' }).selectOptions('last_day');
	await month.getByRole('button').click();
	await expect.element(confirmed).toBeChecked();
	await expect.element(month.getByRole('checkbox')).not.toBeChecked();
	await month.getByRole('checkbox').click();
	await page.getByRole('button', { name: /Approve 2/ }).click();
	await expect.element(page.getByRole('status')).toHaveTextContent('Approved');
	expect(JSON.parse(String(request.mock.calls[0][1].body)).candidates).toMatchObject([
		{
			id: 1,
			scheduleConfirmed: true,
			input: { billingDay: 'last_day', nextBillingDate: '2026-12-31' }
		},
		{ id: 2, scheduleConfirmed: true, input: { billingDay: 18, nextBillingDate: '2026-12-18' } }
	]);
});

it('keeps edits across bulk selection and opens a collapsed invalid row before submission', async () => {
	const request = vi.fn(approve);
	vi.stubGlobal('fetch', request);
	const base = { currency: 'JPY', cycle: 'monthly', billingDay: 15, nextBillingDate: '2027-01-15' };
	render(ImportReview, {
		ja: true,
		endpoint: '/review',
		today: '2027-01-01',
		candidates: [
			{ ...base, id: 3, serviceName: 'A', amount: 100, fieldsToReview: [] },
			{ ...base, id: 8, serviceName: 'B', fieldsToReview: ['amount'] }
		]
	});
	const all = page.getByRole('button', { name: '全選択' });
	const clear = page.getByRole('button', { name: '全解除' });
	const submit = page.getByRole('button', { name: /件の登録を許可/ });
	await expect.element(clear).toBeDisabled();
	await all.click();
	await expect.element(submit).toHaveTextContent('2件の登録を許可');
	await expect.element(page.getByText(/候補 2件 · 要確認 1件/)).toBeVisible();
	const amount = page.getByRole('group', { name: 'B' }).getByLabelText('料金');
	await page.getByText('契約の詳細').nth(1).click();
	expect(document.querySelectorAll('details')[1].open).toBe(false);
	await submit.click();
	await expect.element(amount).toBeVisible();
	expect(request).not.toHaveBeenCalled();
	await amount.fill('250');
	await expect.element(page.getByText(/候補 2件 · 要確認 0件/)).toBeVisible();
	await clear.click();
	await expect.element(submit).toBeDisabled();
	await page.getByRole('checkbox', { name: 'B' }).click();
	await expect.element(amount).toHaveValue(250);
	await expect.element(page.getByText(/未選択の1件/)).toBeVisible();
	await submit.click();
	expect(JSON.parse(String(request.mock.calls[0][1].body)).candidates).toMatchObject([
		{ id: 8, input: { amount: 250 } }
	]);
});

it.each([
	[404, 'your subscription list'],
	[401, 'sign in'],
	[409, 'status changed'],
	[503, 'status unknown']
] as const)('prevents blind resubmission after HTTP %i', async (status, message) => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(null, { status }))
	);
	render(ImportReview, {
		ja: false,
		endpoint: '/review',
		today: '2027-01-01',
		candidates: Array.from({ length: 10 }, (_, i) => ({
			id: i + 1,
			serviceName: 'Candidate ' + i,
			amount: 10,
			currency: 'USD',
			cycle: 'monthly',
			billingDay: 15,
			nextBillingDate: '2027-01-15',
			fieldsToReview: []
		}))
	});
	await page.getByRole('button', { name: 'Select all' }).click();
	const submit = page.getByRole('button', { name: 'Approve 10 for import' });
	await submit.click();
	const alert = page.getByRole('alert');
	await expect.element(alert).toHaveTextContent(message);
	expect(alert.element().parentElement).toBe(submit.element().parentElement);
	await expect.element(submit).toBeDisabled();
	await expect.element(page.getByRole('button', { name: 'Reload' })).toBeVisible();
});
