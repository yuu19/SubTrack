import { expect, test } from '@playwright/test';
import { SubscriptionsPage } from '../pages/SubscriptionsPage';

import { existsSync, readFileSync } from 'node:fs';
// The local Worker must be explicitly enabled; CI supplies dummy bindings and intercepts the API.
test.skip(
	process.env.AI_IMAGE_ENABLED !== 'true' &&
		(!existsSync('.dev.vars') ||
			!/^AI_IMAGE_ENABLED="?true"?$/m.test(readFileSync('.dev.vars', 'utf8'))),
	'Requires image autofill enabled in .dev.vars'
);
test.setTimeout(120000);
for (const firstPayment of [null, '2099-01-31']) {
	test(
		firstPayment
			? 'preserves a 31st billing rule after February'
			: 'keeps extracted amounts and dates editable before a user saves',
		async ({ page, baseURL }) => {
			await page.context().clearCookies();
			const signup = await page.request.post('/api/auth/sign-up/email', {
				headers: { origin: new URL(baseURL!).origin },
				data: {
					name: 'Image test',
					email: crypto.randomUUID() + '@example.com',
					password: 'SubTrack-e2e-password-1'
				}
			});
			expect(signup.ok()).toBeTruthy();
			const subscriptions = new SubscriptionsPage(page);
			let readings = 0;
			await page.route('**/api/subscriptions/image-draft', (route) => {
				readings += 1;
				if (!firstPayment && readings === 1) {
					return route.fulfill({ json: { contracts: [] } });
				}
				return route.fulfill({
					json: {
						contracts: [
							{
								serviceName: 'Netflix',
								planName: 'Test plan',
								recurringAmount: 1234,
								currentCharge: 0,
								currency: null,
								cycle: 'monthly',
								firstPayment,
								nextBilling: '2099-02-28',
								previousPayment: null,
								trialEnd: null,
								contractStart: null,
								receiptIssued: '2026-12-01'
							}
						]
					}
				});
			});
			await subscriptions.gotoSubscriptions();
			const dialog = page.getByRole('dialog');
			const chooseImage = dialog.getByRole('button', { name: /画像を選ぶ|Choose image/ });
			await expect(async () => {
				await page
					.getByRole('button', { name: /1件目を登録|Add your first subscription/i })
					.click();
				await expect(chooseImage).toBeVisible({ timeout: 1000 });
			}).toPass({ timeout: 20000 });
			await expect(chooseImage).toHaveAccessibleDescription(/OpenAI/);
			const chooseScreenshot = async () => {
				const chooser = page.waitForEvent('filechooser');
				await chooseImage.click();
				await (
					await chooser
				).setFiles({
					name: 'sample.png',
					mimeType: 'image/png',
					buffer: Buffer.from('sample')
				});
			};
			await chooseScreenshot();
			if (!firstPayment) {
				await expect(
					dialog.getByText(/契約が見つかりませんでした|No subscription found/)
				).toBeVisible();
				await dialog.getByRole('button', { name: /手入力で続ける|Continue manually/ }).click();
				await expect(dialog.locator('[name=text]')).toHaveValue('');
				await dialog
					.getByRole('button', { name: /テンプレート一覧に戻る|Back to templates/ })
					.click();
				await chooseScreenshot();
			}
			await expect(
				dialog.getByText(/登録前に内容を確認してください|Review the details before saving/)
			).toBeVisible();
			const amounts = dialog.locator('dl').filter({
				hasText: /登録する継続料金|Recurring price to save/
			});
			await expect(amounts.locator('dd')).toHaveText([/1,234/, '0']);
			await expect(dialog.locator('[name=number]')).toHaveValue('1234');
			await expect(dialog.locator('[name=currency]')).toHaveValue('');
			await expect(dialog.locator('[name=datepicker]')).toHaveValue('2099-02-28');
			await expect(dialog.locator('[name=serviceTemplateId]')).toHaveValue('netflix');
			await expect(dialog.getByRole('button', { name: /保存する|Save/ })).toBeDisabled();
			await dialog.locator('[name=currency]').selectOption('JPY');
			await expect(dialog.locator('[name=firstPaymentDate]')).toHaveValue(firstPayment ?? '');
			await expect(dialog.locator('[name=billingDay]')).toHaveValue(firstPayment ? '31' : '28');
			await dialog.locator('[name=billingDay]').selectOption('15');
			await expect(
				dialog.getByText(/最初の請求は入力した日付|The first charge uses/)
			).toBeVisible();
			const cancellationDetails = dialog
				.locator('details')
				.filter({ has: page.locator('[name=cancellationMemo]') });
			await cancellationDetails.locator('summary').click();
			await dialog.locator('[name=cancellationMemo]').fill('Personal note');
			await dialog.locator('[name=text]').fill('Image draft test');
			await expect(dialog.locator('[name=serviceTemplateId]')).toHaveValue('');
			await expect(dialog.locator('[name=cancellationUrl]')).toHaveValue('');
			await expect(dialog.locator('[name=cancellationMemo]')).toHaveValue('Personal note');
			await expect(dialog.locator('[name=number]')).toHaveValue('1234');
			await expect(dialog.locator('[name=planName]')).toHaveValue('Test plan');
			await dialog.getByRole('button', { name: /保存する|Save/ }).click();
			await subscriptions.expectSubscriptionVisible('Image draft test');
		}
	);
}
