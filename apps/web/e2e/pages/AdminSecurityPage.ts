import { expect, type Page } from '@playwright/test';

export class AdminSecurityPage {
	constructor(private readonly page: Page) {}

	async startTotpSetup(password: string) {
		await this.page.goto('/ja/admin/security', { waitUntil: 'networkidle' });
		await this.page.getByPlaceholder('Current password').fill(password);
		const [response] = await Promise.all([
			this.page.waitForResponse((response) =>
				new URL(response.url()).pathname.endsWith('/two-factor/enable')
			),
			this.page.getByRole('button', { name: 'Start setup' }).click()
		]);
		expect(response.ok(), `TOTP setup returned HTTP ${response.status()}`).toBeTruthy();

		const setupKey = this.page.getByRole('main').locator('textarea[readonly]');
		await expect(setupKey).toHaveValue(/^otpauth:\/\/totp\//);
		await expect(this.page.getByText('Backup codes', { exact: true })).toBeVisible();
		return new URL(await setupKey.inputValue());
	}

	async verifyTotp(code: string) {
		await this.page.getByPlaceholder('123456').fill(code);
		await this.page.getByRole('button', { name: 'Verify and enter admin' }).click();
		await expect(this.page).toHaveURL(/\/ja\/admin$/);
		await expect(this.page.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
	}
}
