import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('notification detail keeps only an internal subscription target through sign-in', async ({
	page
}) => {
	const response = await page.goto('/en/subscriptions?subscription=123');
	expect(response?.headers()['cache-control']).toContain('no-store');
	await expect(page).toHaveURL(/\/en\?notificationSubscription=123$/);

	await page.route('**/api/auth/sign-in/social', async (route) => {
		await route.fulfill({ json: { redirect: false } });
	});
	const buttons = page.getByRole('button', { name: 'Sign in with Google to review' });
	await expect(buttons).toHaveCount(2);
	for (const button of [buttons.first(), buttons.last()]) {
		const signIn = page.waitForRequest(
			(request) => new URL(request.url()).pathname === '/api/auth/sign-in/social'
		);
		await button.click();
		expect((await signIn).postDataJSON()).toMatchObject({
			provider: 'google',
			callbackURL: '/en/subscriptions?subscription=123',
			newUserCallbackURL: '/en/subscriptions?subscription=123'
		});
	}

	await page.goto('/en/subscriptions?subscription=https%3A%2F%2Fsomewhere.invalid');
	await expect(page).toHaveURL(/\/en$/);
});

test('notification detail opens the signed-in subscription and falls back after deletion', async ({
	page,
	baseURL
}) => {
	const headers = { origin: new URL(baseURL!).origin };
	const signup = await page.request.post('/api/auth/sign-up/email', {
		headers,
		data: {
			name: 'Notification launch E2E',
			email: `launch-${crypto.randomUUID()}@example.test`,
			password: 'Local-notification-e2e-only-123'
		}
	});
	expect(signup.ok(), await signup.text()).toBeTruthy();

	const serviceName = 'Synthetic renewal reminder';
	const created = await page.request.post('/api/v1/subscriptions', {
		headers,
		data: {
			serviceName,
			amount: 1250,
			currency: 'JPY',
			cycle: 'monthly',
			firstScheduledBillingDate: '2099-01-15',
			billingDay: 15
		}
	});
	expect(created.status()).toBe(201);
	const { subscription } = (await created.json()) as { subscription: { id: number } };
	const target = `/en/subscriptions?subscription=${subscription.id}`;

	// A real signed-in session lands on the requested detail even when coming
	// from the sign-in landing page; no provider or live Push request is made.
	await page.goto(`/en?notificationSubscription=${subscription.id}`);
	await expect(page).toHaveURL(new RegExp(`/en/subscriptions\\?subscription=${subscription.id}$`));
	await expect(page.getByRole('dialog').getByRole('heading', { name: serviceName })).toBeVisible();

	const deleted = await page.request.delete(`/api/v1/subscriptions/${subscription.id}`, {
		headers
	});
	expect(deleted.ok()).toBeTruthy();
	await page.goto(target);
	await expect(page.getByRole('heading', { name: 'Subscriptions', exact: true })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('manifest keeps the existing start URL as the explicit installed app identity', async ({
	request
}) => {
	const response = await request.get('/manifest.webmanifest');
	expect(response.ok()).toBeTruthy();
	expect(await response.json()).toMatchObject({
		id: '/',
		start_url: '/',
		scope: '/',
		display: 'standalone',
		icons: expect.arrayContaining([
			expect.objectContaining({ sizes: '192x192' }),
			expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
			expect.objectContaining({ sizes: '512x512', purpose: 'maskable' })
		])
	});
	expect((await request.get('/images/SubTrack_logo_maskable_512.png')).ok()).toBeTruthy();
	expect((await request.get('/images/SubTrack_notification_badge_96.png')).ok()).toBeTruthy();
});
