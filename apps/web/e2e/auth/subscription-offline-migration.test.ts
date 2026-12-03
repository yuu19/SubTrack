import { expect, test } from '@playwright/test';
import { SubscriptionsPage } from '../pages/SubscriptionsPage';

test('syncs a v1 offline registration after its first scheduled charge has passed', async ({
	page,
	baseURL
}) => {
	await page.context().clearCookies();
	const signup = await page.request.post('/api/auth/sign-up/email', {
		headers: { origin: new URL(baseURL!).origin },
		data: {
			name: 'Offline migration test',
			email: `migration-${crypto.randomUUID()}@example.com`,
			password: 'SubTrack-e2e-password-1'
		}
	});
	expect(signup.ok()).toBeTruthy();
	await page.goto('/favicon.png');
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('dishpage-offline', 1);
				request.onerror = () => reject(request.error);
				request.onupgradeneeded = () => {
					const db = request.result;
					const subscriptions = db.createObjectStore('subscriptions', { keyPath: 'id' });
					const pending = db.createObjectStore('subscription_pending', {
						keyPath: 'key',
						autoIncrement: true
					});
					const payload = {
						serviceName: 'Recovered offline subscription',
						firstPaymentDate: '2024-01-31',
						cycle: 'monthly',
						amount: 900,
						currency: 'JPY',
						color: 'blue',
						iconType: 'preset',
						iconValue: 'box',
						notifyDaysBefore: 3,
						tags: []
					};
					subscriptions.put({ ...payload, id: 'legacy', _clientId: 'legacy', _pending: true });
					pending.add({
						action: 'add',
						clientId: 'legacy',
						payload,
						createdAt: Date.UTC(2024, 0, 30)
					});
				};
				request.onsuccess = () => {
					request.result.close();
					resolve();
				};
			})
	);
	const response = page.waitForResponse(
		(candidate) => candidate.request().method() === 'POST' && candidate.url().endsWith('?/create')
	);
	const subscriptions = new SubscriptionsPage(page);
	await subscriptions.gotoSubscriptions();
	const saved = await response;
	expect(saved.ok()).toBeTruthy();
	const result = await saved.json();
	expect(result.type).toBe('success');
	await subscriptions.expectSubscriptionVisible('Recovered offline subscription');
	await expect(page.getByText(/^(同期待ち|Pending sync)$/)).toHaveCount(0);
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<number>((resolve, reject) => {
						const request = indexedDB.open('dishpage-offline', 2);
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const db = request.result;
							const tx = db.transaction('subscription_pending');
							const count = tx.objectStore('subscription_pending').count();
							count.onsuccess = () => {
								db.close();
								resolve(count.result);
							};
							count.onerror = () => {
								db.close();
								reject(count.error);
							};
						};
					})
			)
		)
		.toBe(0);
	await page.context().setOffline(true);
	await expect(page.getByText(/オフライン中のため|You are offline/)).toBeVisible();
	await page.getByText('Recovered offline subscription', { exact: true }).click();
	await page.getByRole('button', { name: /^(編集する|Edit)$/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel(/^(サービス名|Service name)$/).fill('Edited offline subscription');
	await dialog.getByRole('button', { name: /^(更新する|Update)$/ }).click();
	await subscriptions.expectSubscriptionVisible('Edited offline subscription');
	await expect(page.getByText(/^(同期待ち|Pending sync)$/)).toBeVisible();

	const updated = page.waitForResponse(
		(candidate) => candidate.request().method() === 'POST' && candidate.url().endsWith('?/update')
	);
	await page.context().setOffline(false);
	expect((await updated).ok()).toBeTruthy();
	await expect(page.getByText(/^(同期待ち|Pending sync)$/)).toHaveCount(0);
	await subscriptions.expectSubscriptionVisible('Edited offline subscription');
	await expect(page.getByText('Recovered offline subscription', { exact: true })).toHaveCount(0);
});
