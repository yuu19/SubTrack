import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ImportResults from './ImportResults.svelte';

const candidates = [2, 5, 8].map((id) => ({ id, serviceName: 'Video ' + id, fieldsToReview: [] }));

it('distinguishes missing receipts from deleted subscriptions and partial success', async () => {
	render(ImportResults, {
		ja: true,
		staging: true,
		candidates,
		results: [
			{ id: 2, status: 'saved' },
			{ id: 5, status: 'deleted' },
			{ id: 8, status: 'unconfirmed' }
		]
	});
	await expect.element(page.getByRole('status')).toHaveTextContent('3件中1件が登録済み');
	await expect.element(page.getByText('登録後に削除済み')).toBeVisible();
	await expect.element(page.getByText('登録未確認', { exact: true })).toBeVisible();
	await expect.element(page.getByText(/同じ候補/)).toBeVisible();
	await expect.element(page.getByRole('link')).not.toBeInTheDocument();
});

it('shows the public list without asking to import again after success', async () => {
	render(ImportResults, {
		ja: false,
		staging: false,
		candidates,
		results: [{ id: 5, status: 'saved' }]
	});
	await expect.element(page.getByRole('status')).toHaveTextContent('1 of 1 saved');
	await expect.element(page.getByRole('link')).toHaveAttribute('href', '/en/subscriptions');
	await expect.element(page.getByText(/continue with/)).not.toBeInTheDocument();
});
