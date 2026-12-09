import { expect, test } from '@playwright/test';

const viewports = [360, 390, 768, 1024, 1440, 1920] as const;

for (const locale of ['ja', 'en'] as const) {
	const startLabel = locale === 'ja' ? 'Googleで無料で始める' : 'Start free with Google';
	const demoLabel = locale === 'ja' ? 'ログイン不要のデモ' : 'Try the demo without signing in';

	for (const width of viewports) {
		test(`${locale} landing: layout, signup and demo at ${width}px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(`/${locale}`);
			const main = page.getByRole('main');
			await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1);
			const signup = main.getByRole('button', { name: startLabel }).first();
			await expect(signup).toBeVisible();
			await expect(signup).toBeEnabled();
			await expect(page.locator('header a[href="#pricing"]')).toBeVisible();
			await expect(main.getByRole('link', { name: demoLabel })).toHaveAttribute(
				'href',
				`/${locale}/demo`
			);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				width
			);
			expect((await signup.boundingBox())?.height).toBeGreaterThanOrEqual(44);

			// Intercept before any live Google request. This is the request made by the actual LP control.
			await page.route('**/api/auth/sign-in/social', (route) =>
				route.fulfill({ json: { redirect: false } })
			);
			const requestPromise = page.waitForRequest('**/api/auth/sign-in/social');
			await signup.click();
			const request = await requestPromise;
			expect(request.method()).toBe('POST');
			expect(request.postDataJSON()).toMatchObject({
				provider: 'google',
				callbackURL: `/${locale}/subscriptions`,
				newUserCallbackURL: `/${locale}/subscriptions`
			});

			await main.getByRole('link', { name: demoLabel }).click();
			await expect(page).toHaveURL(new RegExp(`/${locale}/demo$`));
		});
	}

	test(`${locale} landing: SSR metadata, keyboard and legal links`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
		const response = await page.goto(`/${locale}`);
		expect(await response?.text()).toContain('property="og:title"');
		await expect(page.locator('html')).toHaveAttribute('lang', locale);
		await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			`https://subtracknotify.com/${locale}`
		);
		for (const alternate of ['ja', 'en', 'x-default'] as const) {
			await expect(page.locator(`link[rel="alternate"][hreflang="${alternate}"]`)).toHaveAttribute(
				'href',
				`https://subtracknotify.com/${alternate === 'x-default' ? 'ja' : alternate}`
			);
		}
		await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
			'content',
			`https://subtracknotify.com/images/landing/hero-subscriptions-real-${locale}.webp`
		);

		await page.keyboard.press('Tab');
		await expect(page.locator('a[href="#landing-main"]')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('main')).toBeFocused();
		const faq = page.locator('#faq details').first();
		await faq.locator('summary').focus();
		await page.keyboard.press('Enter');
		await expect(faq).toHaveAttribute('open', '');
		await page.keyboard.press('Space');
		await expect(faq).not.toHaveAttribute('open', '');

		await page.locator('header a[href="#pricing"]').click();
		await expect(page).toHaveURL(/#pricing$/);
		await expect(page.locator('#pricing h2')).toBeInViewport();

		for (const path of ['privacy', 'commercial-transactions', 'faq', 'push']) {
			const link = page.locator(`main a[href="/${locale}/${path}"]`).first();
			await expect(link).toBeVisible();
			const target = await page.request.get(`/${locale}/${path}`);
			expect(target.ok()).toBe(true);
		}
	});

	test(`${locale} landing: content and no-account demo with JavaScript off`, async ({
		browser
	}) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			locale: locale === 'ja' ? 'en-US' : 'ja-JP',
			viewport: { width: 360, height: 850 }
		});
		try {
			const page = await context.newPage();
			await page.goto(`/${locale}`);
			await expect(page.locator('#pricing')).toBeVisible();
			await expect(page.getByRole('button', { name: startLabel }).first()).toBeDisabled();
			await expect(page.getByRole('link', { name: demoLabel })).toHaveAttribute(
				'href',
				`/${locale}/demo`
			);
			await expect(page.locator('footer a').first()).toHaveAttribute('href', `/${locale}/faq`);
			await page.locator('#faq summary').first().click();
			await expect(page.locator('#faq details').first()).toHaveAttribute('open', '');
			await page.getByRole('link', { name: demoLabel }).click();
			await expect(page).toHaveURL(new RegExp(`/${locale}/demo$`));
			await expect(page.locator('html')).toHaveAttribute('lang', locale);
		} finally {
			await context.close();
		}
	});
}
