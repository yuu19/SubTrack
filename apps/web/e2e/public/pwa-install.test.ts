import { expect, test, type Page, type Locator, type TestInfo } from '@playwright/test';

async function screenshotGuide(filename: string, guide: Locator, testInfo: TestInfo) {
	const path = testInfo.outputPath(filename);
	await guide.screenshot({ path });
	return path;
}

const iPhoneUa =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

const mockAppleLaunch = (page: Page, standalone: boolean) =>
	page.addInitScript(
		({ userAgent, standalone }) => {
			Object.defineProperties(navigator, {
				userAgent: { value: userAgent, configurable: true },
				platform: { value: 'iPhone', configurable: true },
				maxTouchPoints: { value: 5, configurable: true },
				standalone: { value: standalone, configurable: true }
			});
		},
		{ userAgent: iPhoneUa, standalone }
	);

test('Japanese mobile push guide shows contextual Home Screen steps and remembers dismissal', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await mockAppleLaunch(page, false);
	await page.goto('/ja/push');
	await expect(page.locator('html')).toHaveClass(/\bdark\b/);
	const guide = page.getByRole('region', { name: 'SubTrackをインストール' });
	await expect(guide.getByText('ブラウザの共有メニューを開く')).toBeVisible({ timeout: 15000 });
	await expect(guide.getByText('Safari', { exact: false })).toBeVisible();
	await expect(guide.getByText('メール通知', { exact: false })).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	await testInfo.attach('pwa-ios-guide-ja-390-dark', {
		path: await screenshotGuide('pwa-ios-guide-ja-390-dark.png', guide, testInfo),
		contentType: 'image/png'
	});
	await guide.getByRole('button', { name: 'インストール案内を閉じる' }).click();
	await expect(guide).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('heading', { name: '設定手順' })).toBeVisible();
	await expect(guide).toHaveCount(0);
});

test('English Home Screen Web App skips the inline iPhone installation suggestion', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await mockAppleLaunch(page, true);
	await page.goto('/en/push');
	await expect(page.getByRole('heading', { name: 'Setup steps' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Install SubTrack' })).toHaveCount(0);
	await expect(
		page.getByRole('heading', { name: 'Confirm with a test notification' })
	).toBeVisible();
});

test('desktop native installation requires a click and disappears after the observed event', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto('/en/push');
	await expect
		.poll(() =>
			page.evaluate(() => {
				const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
					prompt: async () => {
						document.documentElement.dataset.testInstallPrompt = 'called';
					},
					userChoice: Promise.resolve({ outcome: 'accepted' })
				});
				return !window.dispatchEvent(event);
			})
		)
		.toBe(true);
	const guide = page.getByRole('region', { name: 'Install SubTrack' });
	const button = guide.getByRole('button', { name: 'Install', exact: true });
	await expect(button).toBeVisible();
	await expect(page.locator('html')).not.toHaveAttribute('data-test-install-prompt', 'called');
	await testInfo.attach('pwa-optional-install-en-1280-light', {
		path: await screenshotGuide('pwa-optional-install-en-1280-light.png', guide, testInfo),
		contentType: 'image/png'
	});
	await button.focus();
	await expect(button).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.locator('html')).toHaveAttribute('data-test-install-prompt', 'called');
	await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
	await expect(guide).toHaveCount(0);
});
