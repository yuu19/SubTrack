import { expect, type Page } from '@playwright/test';
import { BasePage } from './BasePage';

export class CalendarPage extends BasePage {
	constructor(page: Page) {
		super(page);
	}

	async gotoCalendar() {
		await this.goto('/calendar');
	}

	async expectSubscriptionPaymentVisible(serviceName: string, date: string) {
		await expect(
			this.page.locator(`[role=gridcell][data-date="${date}"]`).getByRole('button', {
				name: new RegExp(`^(支払い予定|Payment): ${serviceName}$`)
			})
		).toBeVisible();
	}
}
