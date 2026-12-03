import { expect, test } from '@playwright/test';

test.setTimeout(60000);
test.skip(
	process.env.SUBTRACK_MAINTENANCE_E2E !== 'true',
	'Requires local KV in app maintenance mode'
);

test('shows HTML and API maintenance responses while public pages remain accessible', async ({
	page
}) => {
	const blocked = await page.goto('/ja/subscriptions');
	expect(blocked?.status()).toBe(503);
	expect(blocked?.headers()['cache-control']).toBe('no-store');
	await expect(page.getByRole('heading', { name: 'ただいまメンテナンス中です' })).toBeVisible();

	await page.getByRole('link', { name: 'English' }).click();
	await expect(page).toHaveURL(/\/en\/subscriptions$/);
	await expect(
		page.getByRole('heading', { name: 'SubTrack is undergoing maintenance' })
	).toBeVisible();

	const demo = await page.request.get('/en/demo');
	expect(demo.status()).toBe(200);
	expect(demo.headers()['cache-control']).toBe('no-store');
	const landing = await page.request.get('/en');
	expect(landing.status()).toBe(200);
	expect(landing.headers()['cache-control']).toBe('no-store');
	expect((await page.request.get('/robots.txt')).status()).toBe(200);
	const response = await page.request.post('/api/notifications/dispatch');
	expect(response.status()).toBe(503);
	expect(await response.json()).toMatchObject({ code: 'maintenance' });
});

test('shows the localized maintenance page during SvelteKit client navigation', async ({
	page
}) => {
	expect((await page.goto('/en/demo')).status()).toBe(200);
	const analytics = page.getByRole('button', { name: 'Analysis', exact: true }).first();
	await expect(async () => {
		await analytics.click();
		await expect(analytics).toHaveAttribute('aria-current', 'page', { timeout: 1500 });
	}).toPass({ timeout: 20000 });
	await page.evaluate(() => {
		const link = document.createElement('a');
		link.href = '/en/subscriptions';
		link.textContent = 'Open subscriptions';
		document.body.append(link);
	});
	const dataResponse = page.waitForResponse((response) => {
		return new URL(response.url()).pathname.endsWith('/subscriptions/__data.json');
	});
	await page.getByRole('link', { name: 'Open subscriptions' }).click();
	const data = await dataResponse;
	expect(data.status()).toBe(503);
	expect(await data.json()).toMatchObject({ maintenance: { locale: 'en' } });
	await expect(
		page.getByRole('heading', { name: 'SubTrack is undergoing maintenance' })
	).toBeVisible();
});
