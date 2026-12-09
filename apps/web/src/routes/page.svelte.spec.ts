import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { anonymousLayout } from '@subtrack/schemas/anonymous-layout';
import Page from './(storeFront)/+page.svelte';

describe('public landing page', () => {
	it('renders the main heading', async () => {
		render(Page, {
			params: {},
			form: null,
			data: { ...anonymousLayout(), notificationSubscriptionId: null }
		});

		const heading = page.getByRole('heading', { level: 1 });
		await expect.element(heading).toBeInTheDocument();
	});

	it('presents sign-in as the next step after a notification tap', async () => {
		render(Page, {
			params: {},
			form: null,
			data: { ...anonymousLayout(), notificationSubscriptionId: '42' }
		});

		const buttons = page.getByRole('button', {
			name: /Googleでログインして確認|Sign in with Google to review/
		});
		await expect.element(buttons.first()).toBeEnabled();
		await expect.element(buttons.last()).toBeEnabled();
	});
});
