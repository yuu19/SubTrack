import { expect, test } from '@playwright/test';

for (const locale of ['ja', 'en']) {
	for (const width of [375, 1440]) {
		test(`${locale}: product screenshots render at ${width}px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.emulateMedia({ reducedMotion: 'reduce' });

			await page.goto(`/${locale}`);
			const hero = page.locator('.lp-hero-screenshot img');
			await expect(hero).toHaveAttribute(
				'src',
				`/images/landing/hero-subscriptions-real-${locale}.webp`
			);
			await expect(hero).toBeVisible();
			const displayedHero = await hero.evaluate(async (image: HTMLImageElement) => {
				await image.decode();
				return { src: new URL(image.currentSrc).pathname, width: image.naturalWidth };
			});
			expect(displayedHero).toMatchObject(
				width < 640
					? { src: `/images/landing/hero-subscriptions-mobile-${locale}.webp`, width: 780 }
					: { src: `/images/landing/hero-subscriptions-real-${locale}.webp`, width: 1664 }
			);

			await page.goto(`/${locale}/push`);
			const screenshots = page.locator('img[src^="/images/push-guide/"]');
			await expect(screenshots).toHaveCount(3);
			for (const [index, device] of ['pc', 'android', 'iphone'].entries()) {
				const screenshot = screenshots.nth(index);
				await expect(screenshot).toHaveAttribute(
					'src',
					`/images/push-guide/${device}-notification-toggle-${locale}.webp`
				);
				await screenshot.scrollIntoViewIfNeeded();
				await expect(screenshot).toBeVisible();
				expect(
					await screenshot.evaluate(async (image: HTMLImageElement) => {
						await image.decode();
						return image.naturalWidth / image.clientWidth;
					})
				).toBeGreaterThanOrEqual(1.9);
			}
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				width
			);
		});
	}
}
