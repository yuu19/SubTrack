import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { SubscriptionsPage } from '../pages';

test.use({ storageState: { cookies: [], origins: [] } });

const settings = '/en/me/settings#notification-settings';
// Capture the whole settings section without fixed navigation obscuring it.
const screenshotStyle = 'header, nav, [data-sonner-toaster] { visibility: hidden !important; }';
const keys = { p256dh: 'B' + 'a'.repeat(86), auth: 'a'.repeat(22) };
const makeEndpoint = () => 'https://fcm.googleapis.com/fcm/send/test-' + randomUUID();

async function signup(page: Page, baseURL: string) {
	const res = await page.request.post('/api/auth/sign-up/email', {
		headers: { origin: new URL(baseURL).origin },
		data: {
			name: 'Synthetic tester',
			email: randomUUID() + '@example.com',
			password: 'TestPassword-safe-1234'
		}
	});
	expect(res.ok(), await res.text()).toBe(true);
	return (await res.json()).user.id as string;
}

async function simulatePush(
	page: Page,
	options: {
		endpoint: string;
		permission?: NotificationPermission;
		outcome?: NotificationPermission;
		apple?: boolean;
		standalone?: boolean;
		android?: boolean;
		unsupported?: boolean;
		failOnce?: boolean;
	}
) {
	await page.addInitScript(
		({
			endpoint,
			permission,
			outcome,
			apple,
			standalone,
			android,
			unsupported,
			failOnce,
			keys
		}) => {
			let granted = permission ?? 'default';
			let subscribed = false;
			let fail = failOnce;
			const subscription = {
				endpoint,
				expirationTime: null,
				toJSON: () => ({ endpoint, keys, expirationTime: null }),
				unsubscribe: async () => {
					subscribed = false;
					return true;
				}
			};
			const bag = window as typeof window & { pushPermissionRequests: number };
			bag.pushPermissionRequests = 0;
			if (apple)
				Object.defineProperties(navigator, {
					userAgent: {
						configurable: true,
						value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Mobile'
					},
					platform: { configurable: true, value: 'iPhone' },
					standalone: { configurable: true, value: Boolean(standalone) }
				});
			if (android)
				Object.defineProperty(navigator, 'userAgent', {
					configurable: true,
					value: 'Mozilla/5.0 (Linux; Android 15) Chrome/143 Mobile'
				});
			if (unsupported) {
				Reflect.deleteProperty(window, 'PushManager');
				return;
			}
			Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
			Object.defineProperty(window, 'Notification', {
				configurable: true,
				value: {
					get permission() {
						return granted;
					},
					requestPermission: async () => {
						bag.pushPermissionRequests++;
						granted = outcome ?? 'granted';
						return granted;
					}
				}
			});
			const registration = {
				active: {},
				pushManager: {
					getSubscription: async () => (subscribed ? subscription : null),
					subscribe: async () => {
						if (fail) {
							fail = false;
							throw new Error('synthetic browser failure');
						}
						subscribed = true;
						return subscription;
					}
				}
			};
			Object.defineProperty(navigator, 'serviceWorker', {
				configurable: true,
				value: Object.assign(new EventTarget(), {
					getRegistration: async () => registration,
					register: async () => registration,
					ready: Promise.resolve(registration)
				})
			});
		},
		{ ...options, keys }
	);
}

test('mobile device registration does not change account choice; a test is confirmed only after tap', async ({
	page,
	baseURL
}, info) => {
	const user = await signup(page, baseURL!);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await simulatePush(page, { endpoint: makeEndpoint(), android: true, failOnce: true });
	const other = await page.request.post('/api/push-subscriptions', {
		data: { expectedUserId: user, endpoint: makeEndpoint(), keys }
	});
	expect(other.ok(), await other.text()).toBe(true);
	const otherId = (await other.json()).deviceId;
	const panel = page.locator('#notification-settings');
	await page.goto(settings);
	await expect(panel.getByText('Registered devices')).toBeVisible();
	await expect(panel.getByRole('button', { name: 'Turn push reminders on' })).toBeVisible();
	await expect(panel.getByText('This device is registered.', { exact: false })).toHaveCount(0);
	const enable = panel.getByRole('button', { name: 'Enable push notifications' });
	await enable.click();
	await expect(panel.getByRole('alert')).toContainText("We couldn't register this device");
	await page.route(
		'**/api/push-subscriptions',
		async (route) => {
			if (route.request().method() === 'POST') await route.fulfill({ status: 503 });
			else await route.continue();
		},
		{ times: 1 }
	);
	await panel.getByRole('button', { name: 'Try again' }).click();
	await expect(panel.getByRole('alert')).toContainText("We couldn't verify registration");
	await expect(panel.getByRole('button', { name: 'Send a test notification' })).toHaveCount(0);
	await panel.getByRole('button', { name: 'Try again' }).click();
	await expect(
		panel.getByText('but push reminders are off for your account', { exact: false })
	).toBeVisible();

	let deliveries = 0;
	await page.route('**/api/notifications/test', async (route) => {
		deliveries++;
		expect((route.request().postDataJSON() as { deviceId: number }).deviceId).not.toBe(otherId);
		await route.fulfill({
			status: 202,
			json: { state: 'accepted', expiresAt: new Date(Date.now() + 600000).toISOString() }
		});
	});
	const testToken = randomUUID();
	await page.route('**/api/notifications/test/confirm', async (route) => {
		expect(route.request().postDataJSON().testId).toBe(testToken);
		await route.fulfill({ json: { state: 'confirmed' } });
	});
	const testButton = panel.getByRole('button', { name: 'Send a test notification' });
	await testButton.focus();
	await page.keyboard.press('Enter');
	await expect(
		panel.getByText('The push service accepted the test.', { exact: false })
	).toBeVisible();
	await expect(panel.getByText(/receipt confirmed/)).toHaveCount(0);
	expect(deliveries).toBe(1);
	await page.evaluate((token) => {
		location.hash = 'push-test=' + token;
	}, testToken);
	await expect(panel.getByText(/receipt confirmed/)).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	const emailLabel = panel.getByText('Email notifications', { exact: true });
	await expect
		.poll(() =>
			emailLabel.evaluate((label) => {
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = 1;
				const context = canvas.getContext('2d')!;
				const luminance = (color: string) => {
					context.clearRect(0, 0, 1, 1);
					context.fillStyle = color;
					context.fillRect(0, 0, 1, 1);
					const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => {
						const channel = value / 255;
						return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
					});
					return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
				};
				const backdrop = label.closest('.bg-background')!;
				const surface = luminance(getComputedStyle(backdrop).backgroundColor);
				const foreground = luminance(getComputedStyle(label).color);
				return surface < 0.15 ? (foreground + 0.05) / (surface + 0.05) : 0;
			})
		)
		.toBeGreaterThanOrEqual(4.5);
	const image = await panel.screenshot({ style: screenshotStyle });
	await info.attach('push-settings-390-dark-en', { body: image, contentType: 'image/png' });
	if (process.env.SUBTRACK_PUSH_SCREENSHOTS) {
		mkdirSync(process.env.SUBTRACK_PUSH_SCREENSHOTS, { recursive: true });
		await panel.screenshot({
			path: process.env.SUBTRACK_PUSH_SCREENSHOTS + '/settings-mobile-dark-en.png',
			style: screenshotStyle
		});
	}

	const toggle = panel.getByRole('button', { name: 'Turn push reminders on' });
	await page.route('**/api/user-config', async (route) => route.fulfill({ status: 503 }), {
		times: 1
	});
	await toggle.click();
	await expect(
		panel.getByText("We couldn't save your notification preference.", { exact: false })
	).toBeVisible();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await toggle.click();
	await expect(panel.getByRole('button', { name: 'Turn push reminders off' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await panel.getByRole('button', { name: 'Remove device', exact: true }).click();
	await expect(panel.getByRole('button', { name: `Remove device ${otherId}` })).toBeVisible();
	await expect(panel.getByRole('button', { name: 'Turn push reminders off' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await panel.getByRole('button', { name: `Remove device ${otherId}` }).click();
	await expect(
		panel.getByText('There are no registered devices to receive push reminders.').first()
	).toBeVisible();
	const preview = panel.getByLabel('Notification preview');
	await expect(preview).toHaveValue('summary');
	await preview.selectOption('private');
	await panel.getByRole('button', { name: 'Save preview settings' }).click();
	await expect(panel.getByRole('button', { name: 'Save preview settings' })).toHaveCount(0);
	await page.reload();
	await expect(preview).toHaveValue('private');
});

test('iPhone browser guides installation; Home Screen app may ask from a click and distinguishes dismissal', async ({
	page,
	baseURL,
	context
}) => {
	await signup(page, baseURL!);
	const storageState = await context.storageState();
	await page.setViewportSize({ width: 390, height: 844 });
	await simulatePush(page, { endpoint: makeEndpoint(), apple: true });
	await page.goto('/ja/me/settings#notification-settings');
	await expect(page.getByText('ホーム画面に追加して、更新通知を受け取りましょう')).toBeVisible();
	const pwaContext = await page
		.context()
		.browser()!
		.newContext({ storageState, viewport: { width: 390, height: 844 } });
	try {
		const installed = await pwaContext.newPage();
		await simulatePush(installed, {
			endpoint: makeEndpoint(),
			apple: true,
			standalone: true,
			outcome: 'default'
		});
		await installed.goto(settings);
		const panel = installed.locator('#notification-settings');
		await expect(panel.getByRole('region', { name: 'Install SubTrack' })).toHaveCount(0);
		await expect
			.poll(() => installed.evaluate(() => Reflect.get(window, 'pushPermissionRequests')))
			.toBe(0);
		await panel.getByRole('button', { name: 'Enable push notifications' }).click();
		await expect(panel.getByText(/No notification permission was selected/)).toBeVisible();
	} finally {
		await pwaContext.close();
	}
});

test('desktop shows permission blocked and offline recovery; unsupported browser keeps email', async ({
	page,
	baseURL,
	context
}, info) => {
	await signup(page, baseURL!);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.emulateMedia({ colorScheme: 'light' });
	await simulatePush(page, { endpoint: makeEndpoint(), outcome: 'denied' });
	await page.goto('/ja/me/settings#notification-settings');
	const panel = page.locator('#notification-settings');
	await panel.getByRole('button', { name: 'プッシュ通知を有効にする' }).click();
	await expect(panel.getByText('ブロック中', { exact: false }).first()).toBeVisible();
	await panel.getByText('通知が届かない場合').click();
	await expect(panel.getByText('OS側のブラウザ通知', { exact: false })).toBeVisible();
	if (process.env.SUBTRACK_PUSH_SCREENSHOTS)
		await panel.screenshot({
			path: process.env.SUBTRACK_PUSH_SCREENSHOTS + '/settings-desktop-light-ja.png',
			style: screenshotStyle
		});
	await info.attach('push-settings-1280-light-ja', {
		body: await panel.screenshot({ style: screenshotStyle }),
		contentType: 'image/png'
	});
	await context.setOffline(true);
	await expect(panel.getByRole('status').filter({ hasText: 'オフラインです' })).toBeVisible();
	await context.setOffline(false);
	const other = await context.newPage();
	await simulatePush(other, { endpoint: makeEndpoint(), unsupported: true });
	await other.goto(settings);
	const otherPanel = other.locator('#notification-settings');
	await expect(otherPanel.getByText('Email notifications', { exact: true })).toBeVisible();
	await expect(otherPanel.getByRole('button', { name: 'Enable push notifications' })).toHaveCount(
		0
	);
});

test('first successful creation describes actual reminder and keeps a dismissed prompt quiet', async ({
	page,
	baseURL
}) => {
	await signup(page, baseURL!);
	await simulatePush(page, { endpoint: makeEndpoint() });
	const list = new SubscriptionsPage(page);
	await page.goto('/en/subscriptions');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await list.addSubscription({
		serviceName: 'Synthetic Reminder',
		amount: 500,
		firstPaymentDate: '2099-02-15'
	});
	const prompt = page.getByRole('dialog').filter({ hasText: 'Synthetic Reminder' });
	await expect(prompt.getByText(/February 15, 2099/)).toBeVisible();
	await expect(prompt.getByText(/February 12, 2099/)).toBeVisible();
	await prompt.getByRole('button', { name: /later/i }).click();
	await expect(prompt).toHaveCount(0);
	await list.addSubscription({
		serviceName: 'Synthetic Second',
		amount: 600,
		firstPaymentDate: '2099-02-16'
	});
	await list.expectSubscriptionVisible('Synthetic Second');
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('shared browser cannot claim another owner endpoint and logout removes the current registration', async ({
	page,
	baseURL,
	playwright
}) => {
	const user = await signup(page, baseURL!);
	const endpoint = makeEndpoint();
	const different = await playwright.request.newContext({ baseURL });
	try {
		const signed = await different.post('/api/auth/sign-up/email', {
			headers: { origin: new URL(baseURL!).origin },
			data: {
				name: 'Second synthetic tester',
				email: randomUUID() + '@example.com',
				password: 'TestPassword-safe-1234'
			}
		});
		expect(signed.ok(), await signed.text()).toBe(true);
		const otherUser = (await signed.json()).user.id as string;
		await simulatePush(page, { endpoint, permission: 'granted' });
		await page.goto(settings);
		const panel = page.locator('#notification-settings');
		await panel.getByRole('button', { name: 'Enable push notifications' }).click();
		await expect(
			panel.getByText('but push reminders are off for your account', { exact: false })
		).toBeVisible();
		const blocked = await different.post('/api/push-subscriptions', {
			data: { endpoint, keys, expectedUserId: otherUser }
		});
		expect(blocked.status()).toBe(409);
		const otherState = await different.post('/api/push-subscriptions/status', {
			data: { endpoint, keys, expectedUserId: otherUser }
		});
		expect(await otherState.json()).toEqual({ devices: [], currentDeviceId: null });
		const serverDelete = page.waitForResponse(
			(response) =>
				response.url().endsWith('/api/push-subscriptions') &&
				response.request().method() === 'DELETE'
		);
		await page.getByRole('button', { name: 'Logout', exact: true }).click();
		expect((await serverDelete).ok()).toBe(true);
		await expect(page.getByRole('heading', { name: 'Notifications' })).toHaveCount(0);
		const newer = await different.post('/api/push-subscriptions', {
			data: { endpoint, keys, expectedUserId: otherUser }
		});
		expect(newer.ok(), await newer.text()).toBe(true);
		expect(user).not.toBe(otherUser);
	} finally {
		await different.dispose();
	}
});
