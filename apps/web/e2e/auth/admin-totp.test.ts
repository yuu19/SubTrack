import { createHmac } from 'node:crypto';
import { decodeBase32IgnorePadding } from '@oslojs/encoding';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import { AdminSecurityPage } from '../pages/AdminSecurityPage';

function generateAuthenticatorCode(secret: string) {
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
	const digest = createHmac('sha1', decodeBase32IgnorePadding(secret)).update(counter).digest();
	const offset = digest[digest.length - 1] & 0x0f;
	const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
	return String(code).padStart(6, '0');
}

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(90_000);

test('administrator enrolls an authenticator from the browser', async ({ page, baseURL }) => {
	const password = 'SubTrack-e2e-password-1';
	const signUp = await page.request.post('/api/auth/sign-up/email', {
		headers: { origin: new URL(baseURL!).origin },
		data: {
			name: 'Admin TOTP test',
			email: `admin-totp-${crypto.randomUUID()}@example.com`,
			password
		}
	});
	expect(signUp.ok()).toBeTruthy();
	const { user } = (await signUp.json()) as { user: { id: string } };

	const db = new Database(process.env.E2E_DB_PATH ?? '.tmp/e2e/subtrack-e2e.sqlite', {
		fileMustExist: true
	});
	try {
		expect(db.prepare("UPDATE user SET role = 'admin' WHERE id = ?").run(user.id).changes).toBe(1);
	} finally {
		db.close();
	}

	const security = new AdminSecurityPage(page);
	const setupKey = await security.startTotpSetup(password);
	const secret = setupKey.searchParams.get('secret');
	expect(secret).toBeTruthy();
	await security.verifyTotp(generateAuthenticatorCode(secret!));
});
