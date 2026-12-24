import { expect, test } from '@playwright/test';
import {
	introductoryPriceDraft,
	introductoryPriceImage
} from '../fixtures/subscription-introductory-price';
import { SubscriptionsPage } from '../pages/SubscriptionsPage';

test.skip(
	!process.env.SUBTRACK_PRODUCTION_STORAGE_STATE,
	'Set SUBTRACK_PRODUCTION_STORAGE_STATE to a dedicated production test account session.'
);

test('reads a real introductory-price screenshot on production without saving', async ({
	page
}) => {
	const subscriptions = new SubscriptionsPage(page);
	await subscriptions.gotoSubscriptions();
	await subscriptions.expectLoaded();

	const dialog = page.getByRole('dialog');
	const chooseImage = dialog.getByRole('button', { name: /^(画像を選ぶ|Choose image)$/ });
	await expect(async () => {
		if (!(await dialog.isVisible())) {
			await page
				.getByRole('button', {
					name: /^(サブスクを追加|Add subscription|1件目を登録|Add your first subscription)$/
				})
				.first()
				.click();
		}
		await expect(chooseImage).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 20_000 });

	const responsePromise = page.waitForResponse(
		(response) =>
			new URL(response.url()).pathname === '/api/subscriptions/image-draft' &&
			response.request().method() === 'POST',
		{ timeout: 60_000 }
	);
	const chooserPromise = page.waitForEvent('filechooser');
	await chooseImage.click();
	await (await chooserPromise).setFiles(introductoryPriceImage);

	const response = await responsePromise;
	expect(response.ok(), `Production image draft returned HTTP ${response.status()}`).toBe(true);
	expect(await response.json()).toMatchObject({
		contracts: [
			{
				serviceName: introductoryPriceDraft.serviceName,
				recurringAmount: introductoryPriceDraft.recurringAmount,
				currentCharge: introductoryPriceDraft.currentCharge,
				currency: introductoryPriceDraft.currency,
				cycle: introductoryPriceDraft.cycle,
				nextBilling: introductoryPriceDraft.nextBilling
			}
		]
	});

	const amounts = dialog
		.locator('dl')
		.filter({ hasText: /登録する継続料金|Recurring price to save/ });
	await expect(amounts.locator('dd')).toHaveText([/1,200/, /500/]);
	await expect(dialog.locator('[name=number]')).toHaveValue(
		String(introductoryPriceDraft.recurringAmount)
	);
	await expect(dialog.locator('[name=currency]')).toHaveValue(introductoryPriceDraft.currency);
	await expect(dialog.locator('[name=datepicker]')).toHaveValue(introductoryPriceDraft.nextBilling);
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
});
