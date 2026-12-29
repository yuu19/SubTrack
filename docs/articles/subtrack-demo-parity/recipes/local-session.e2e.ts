import { randomUUID } from 'node:crypto';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

const origin = 'http://127.0.0.1:4173';

test.setup('create a local disposable account', { sessions: ['local-user'] }, async ({
	app,
	browser,
	screen,
	session
}) => {
	const response = await fetch(origin + '/api/auth/sign-up/email', {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin },
		body: JSON.stringify({
			name: 'Local E2E Fixture',
			email: `fixture+${randomUUID()}@example.com`,
			password: `Local-E2E-${randomUUID()}`
		})
	});
	if (!response.ok) throw new Error(`Local fixture signup failed (HTTP ${response.status})`);

	const cookies = response.headers.getSetCookie().map((header) => {
		const pair = header.split(';', 1)[0];
		const split = pair.indexOf('=');
		if (split < 1) throw new Error('Malformed cookie from the local fixture');
		return { url: origin, name: pair.slice(0, split), value: pair.slice(split + 1) };
	});
	if (!cookies.length) throw new Error('Local fixture did not return a session cookie');
	await browser.setCookies(cookies);
	await app.open('/ja/subscriptions');
	await expect(screen.getByRole('heading', 'サブスク管理')).toBeVisible();
	await session.save('local-user');
});
