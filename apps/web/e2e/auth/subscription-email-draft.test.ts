import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SubscriptionsPage } from '../pages/SubscriptionsPage';

test.skip(
	process.env.AI_EMAIL_ENABLED !== 'true' &&
		(!existsSync('.dev.vars') ||
			!/^AI_EMAIL_ENABLED="?true"?$/m.test(readFileSync('.dev.vars', 'utf8'))),
	'Requires email detection enabled in .dev.vars'
);

test.setTimeout(120000);

test('reviews edited email excerpts and saves two extracted subscriptions', async ({
	page,
	baseURL
}) => {
	await page.context().clearCookies();
	const signup = await page.request.post('/api/auth/sign-up/email', {
		headers: { origin: new URL(baseURL!).origin },
		data: {
			name: 'Email test',
			email: crypto.randomUUID() + '@example.com',
			password: 'SubTrack-e2e-password-1'
		}
	});
	expect(signup.ok()).toBeTruthy();

	const subscriptions = new SubscriptionsPage(page);
	const selected = ['Archive plan', 'Music plan'];
	let extracted: unknown;
	await page.route('**/api/subscriptions/email-draft', (route) => {
		extracted = route.request().postDataJSON();
		return route.fulfill({
			json: {
				contracts: selected.map((serviceName) => ({
					serviceName,
					planName: null,
					recurringAmount: 1000,
					currentCharge: null,
					currency: 'JPY',
					cycle: 'monthly',
					firstPayment: null,
					nextBilling: '2099-02-28',
					previousPayment: null,
					trialEnd: null,
					contractStart: null,
					receiptIssued: null
				}))
			}
		});
	});

	await page.goto('/subscriptions', { waitUntil: 'commit' });
	await subscriptions.expectLoaded();
	const dialog = page.getByRole('dialog');
	const choose = dialog.getByRole('button', { name: /メールファイルを選ぶ|Choose email files/ });
	await expect(async () => {
		await page
			.getByRole('button', {
				name: /^(1件目を登録|Add your first subscription|サブスクを追加|Add subscription)$/i
			})
			.first()
			.click();
		await expect(choose).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 20000 });

	const chooser = page.waitForEvent('filechooser');
	await choose.click();
	await (
		await chooser
	).setFiles([
		{
			name: 'archive.eml',
			mimeType: 'message/rfc822',
			buffer: Buffer.from(
				'From: Billing <sender@example.com>\r\nSubject: Archive plan\r\n\r\nBilled monthly\r\nPrivate address'
			)
		},
		{
			name: 'music.eml',
			mimeType: 'message/rfc822',
			buffer: Buffer.from(
				'From: Billing <sender@example.com>\r\nSubject: Music plan\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>JPY 1000 per month</p><img src="https://example.com/pixel">'
			)
		}
	]);
	const archiveExcerpt = dialog.getByRole('textbox', { name: 'archive.eml' });
	await expect(archiveExcerpt).toHaveValue(/Private address/);
	await archiveExcerpt.fill('Archive plan. Billed monthly');
	await expect(dialog.getByRole('textbox', { name: 'music.eml' })).toHaveValue(
		'Music plan\n\nJPY 1000 per month'
	);
	expect(extracted).toBeUndefined();
	await dialog.getByRole('button', { name: /抜粋を送信して検出|Send excerpts and detect/ }).click();
	await dialog.getByRole('button', { name: /Archive plan/ }).click();
	expect(extracted).toEqual({
		excerpts: ['Archive plan. Billed monthly', 'Music plan\n\nJPY 1000 per month']
	});
	await dialog.locator('[name=text]').fill('Edited archive plan');
	await dialog.getByRole('button', { name: /保存する|Save/ }).click();
	await dialog.getByRole('button', { name: /Music plan/ }).click();
	await expect(dialog.locator('[name=text]')).toHaveValue('Music plan');
	await expect(dialog.locator('[name=firstPaymentDate]')).toHaveValue('');
	const save = dialog.getByRole('button', { name: /保存する|Save/ });
	await expect(save).toBeEnabled();
	await save.click();
	await expect(dialog).not.toBeVisible();
	await subscriptions.expectSubscriptionVisible('Edited archive plan');
	await subscriptions.expectSubscriptionVisible('Music plan');
});
