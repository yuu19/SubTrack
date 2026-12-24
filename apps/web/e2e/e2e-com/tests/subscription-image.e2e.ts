import { readFile } from 'node:fs/promises';
import { beforeEach, test, type WebFixtures } from '@e2e-dev/web';
import { expect, type TestFixtures } from 'e2e';
import {
	introductoryPriceDraft,
	introductoryPriceImage
} from '../../fixtures/subscription-introductory-price';

beforeEach(async ({ app, browser }) => {
	await app.open('/ja');
	const signupStatus = await browser.evaluate(async () => {
		const response = await fetch('/api/auth/sign-up/email', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				name: 'Image test',
				email: crypto.randomUUID() + '@example.com',
				password: 'SubTrack-e2e-password-1'
			})
		});
		return response.status;
	});
	expect(signupStatus).toBe(200);

	await browser.route('**/api/subscriptions/image-draft', (route) =>
		route.fulfill({ json: { contracts: [introductoryPriceDraft] } })
	);

	await app.open('/ja/subscriptions');
});

async function assertPrices({
	browser,
	screen
}: Pick<TestFixtures, 'screen'> & Pick<WebFixtures, 'browser'>) {
	await expect(
		screen.getByText(/スクリーンショットから自動入力|Fill in details from a screenshot/)
	).toBeVisible();
	await expect(
		screen.getByText(/選んだ画像はOpenAIに送信されます|The selected image is sent to OpenAI/)
	).toBeVisible();
	await screen.getByRole('button', /^(画像を選ぶ|Choose image)$/).setInputFiles({
		name: 'subscription-introductory-price.png',
		mimeType: 'image/png',
		buffer: await readFile(introductoryPriceImage)
	});

	await expect(
		screen.getByText(/登録前に内容を確認してください|Review the details before saving/)
	).toBeVisible();
	await expect(
		browser.locator('dl > div').filter({ hasText: /登録する継続料金|Recurring price to save/ })
	).toContainText('1,200');
	await expect(
		browser
			.locator('dl > div')
			.filter({ hasText: /画像に記載の今回請求額|Current charge shown in the image/ })
	).toContainText(/[¥￥]500/);
	await expect(browser.locator('[name=number]')).toHaveValue(
		String(introductoryPriceDraft.recurringAmount)
	);
	await expect(browser.locator('[name=currency]')).toHaveValue(introductoryPriceDraft.currency);
}

test('the mobile registration flow distinguishes the initial and recurring charges', async ({
	browser,
	screen
}) => {
	await screen.getByRole('button', /1件目を登録|Add your first subscription/i).click();
	await assertPrices({ browser, screen });
});

if (process.env.SUBTRACK_E2E_AGENT_MODEL) {
	test('a new user can find image registration on a narrow screen', async ({
		agent,
		browser,
		screen
	}) => {
		await agent.act(
			'初めて使う人として、契約画面のスクリーンショットを使ってサブスクを登録できる場所を開いてください。画像はまだ選ばず、画像を選べる状態で止まってください。'
		);
		await assertPrices({ browser, screen });
	});
}
