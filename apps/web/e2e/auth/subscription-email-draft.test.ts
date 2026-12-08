import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SubscriptionsPage } from '../pages/SubscriptionsPage';

test.skip(
	process.env.AI_EMAIL_ENABLED !== 'true' &&
		(!existsSync('.dev.vars') ||
			!/^AI_EMAIL_ENABLED="?true"?$/m.test(readFileSync('.dev.vars', 'utf8'))),
	'Requires email detection enabled in .dev.vars'
);

test.setTimeout(120000);

test('prioritizes long excerpts and retains email candidates after manual registration', async ({
	page,
	baseURL
}) => {
	await page.context().clearCookies();
	const signup = await page.request.post('/api/auth/sign-up/email', {
		headers: { origin: new URL(baseURL!).origin },
		data: {
			name: 'Email test',
			email: crypto.randomUUID() + '@example.com',
			password: 'SubTrack-e2e-password-1'
		}
	});
	expect(signup.ok()).toBeTruthy();

	const subscriptions = new SubscriptionsPage(page);
	const selected = ['Archive plan', 'Music plan'];
	const extracted: unknown[] = [];
	await page.route('**/api/subscriptions/email-draft', (route) => {
		extracted.push(route.request().postDataJSON());
		const services = extracted.length === 1 ? ['Previous candidate'] : selected;
		return route.fulfill({
			json: {
				contracts: services.map((serviceName) => ({
					serviceName,
					planName: null,
					recurringAmount: 1000,
					currentCharge: null,
					currency: 'JPY',
					cycle: 'monthly',
					firstPayment: null,
					nextBilling: '2099-02-28',
					previousPayment: null,
					trialEnd: null,
					contractStart: null,
					receiptIssued: null
				}))
			}
		});
	});

	await page.goto('/subscriptions', { waitUntil: 'commit' });
	await subscriptions.expectLoaded();
	const dialog = page.getByRole('dialog');
	const choose = dialog.getByRole('button', { name: /メールファイルを選ぶ|Choose email files/ });
	await expect(async () => {
		await page
			.getByRole('button', {
				name: /^(1件目を登録|Add your first subscription|サブスクを追加|Add subscription)$/i
			})
			.first()
			.click();
		await expect(choose).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 20000 });

	await expect(choose).toHaveAccessibleDescription(/合わせて1日3回|share 3 attempts/);
	const files = [
		{
			name: 'archive.eml',
			mimeType: 'message/rfc822',
			buffer: Buffer.from(
				'From: Billing <sender@example.com>\r\nSubject: Archive plan\r\nDate: Tue, 01 Dec 2026 00:15:00 +0900\r\n\r\nBilled monthly\r\nPrivate address'
			)
		},
		{
			name: 'music.eml',
			mimeType: 'message/rfc822',
			buffer: Buffer.from(
				'From: Billing <sender@example.com>\r\nSubject: Music plan\r\nDate: Mon, 30 Nov 2026 23:00:00 +0000\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' +
					`<p>${'Read our general service information online. '.repeat(160)}</p><p>JPY 1000 per month</p><img src="https://example.com/pixel">`
			)
		}
	];
	async function chooseEmails() {
		const chooser = page.waitForEvent('filechooser');
		await choose.click();
		await (await chooser).setFiles(files);
	}

	await chooseEmails();
	const archiveExcerpt = dialog.getByRole('textbox', { name: 'archive.eml' });
	const archiveSentAt = 'Sent at (UTC): 2026-11-30T15:15:00.000Z';
	const editedArchiveExcerpt = archiveSentAt + '\n\nArchive plan. Billed monthly';
	const musicInput = dialog.getByRole('textbox', { name: /music.eml/ });
	await expect(archiveExcerpt).toHaveValue(
		archiveSentAt + '\n\nArchive plan\n\nBilled monthly\nPrivate address'
	);
	await expect(
		dialog.getByText(/長いメールの一部を省略|Parts of this long email were omitted/)
	).toBeVisible();
	await expect(musicInput).toHaveValue(
		/Sent at \(UTC\): 2026-11-30T23:00:00.000Z[\s\S]+JPY 1000 per month/
	);
	const musicExcerpt = await musicInput.inputValue();
	expect(musicExcerpt.length).toBeLessThanOrEqual(4000);
	expect(extracted).toHaveLength(0);
	const detect = dialog.getByRole('button', {
		name: /抜粋を送信して検出|Send excerpts and detect/
	});
	await detect.click();
	const previous = dialog.getByRole('button', { name: /Previous candidate/ });
	await expect(previous).toBeVisible();

	await chooseEmails();
	await archiveExcerpt.fill(editedArchiveExcerpt);
	await expect(detect).toBeDisabled();
	await expect(previous).toBeVisible();
	expect(extracted).toHaveLength(1);
	await dialog
		.getByRole('checkbox', {
			name: /未登録の候補を置き換える|Replace unsaved candidates/
		})
		.check();
	await detect.click();
	await expect(previous).not.toBeVisible();
	const archive = dialog.getByRole('button', { name: /Archive plan/ });
	await expect(archive).toBeVisible();
	expect(extracted[1]).toEqual({ excerpts: [editedArchiveExcerpt, musicExcerpt] });

	await dialog.getByRole('button', { name: /手動で入力する|Enter manually/ }).click();
	await dialog.locator('[name=text]').fill('Manual plan');
	await dialog.locator('[name=select]').selectOption('monthly');
	await dialog.locator('[name=number]').fill('350');
	await dialog.locator('[name=datepicker]').fill('2099-02-28');
	await dialog.getByRole('button', { name: /保存する|Save/ }).click();
	await archive.click();
	await dialog.locator('[name=text]').fill('Edited archive plan');
	await dialog.getByRole('button', { name: /保存する|Save/ }).click();
	await dialog.getByRole('button', { name: /Music plan/ }).click();
	await expect(dialog.locator('[name=text]')).toHaveValue('Music plan');
	await expect(dialog.locator('[name=firstPaymentDate]')).toHaveValue('');
	const save = dialog.getByRole('button', { name: /保存する|Save/ });
	await expect(save).toBeEnabled();
	await save.click();
	await expect(dialog).not.toBeVisible();
	await subscriptions.expectSubscriptionVisible('Manual plan');
	await subscriptions.expectSubscriptionVisible('Edited archive plan');
	await subscriptions.expectSubscriptionVisible('Music plan');
});
