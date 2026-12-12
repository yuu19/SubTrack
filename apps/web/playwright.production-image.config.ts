import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: './e2e/production',
	testMatch: 'subscription-image-draft.test.ts',
	retries: 0,
	workers: 1,
	timeout: 90_000,
	reporter: 'list',
	use: {
		baseURL: 'https://subtracknotify.com',
		browserName: 'chromium',
		storageState: process.env.SUBTRACK_PRODUCTION_STORAGE_STATE,
		serviceWorkers: 'block'
	}
});
