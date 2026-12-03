import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, type ViteUserConfig } from 'vitest/config';
import { sentrySvelteKit } from '@sentry/sveltekit';
import { paraglideOptions } from './scripts/paraglide-options.mjs';

export default defineConfig({
	plugins: [
		// Disable build telemetry everywhere; local checks must also skip source map uploads.
		sentrySvelteKit({
			telemetry: false,
			autoUploadSourceMaps: !process.env.VITEST && process.env.SUBTRACK_LOCAL_CHECK !== 'true'
		}),
		tailwindcss(),
		sveltekit(),
		paraglideVitePlugin(paraglideOptions)
	] as unknown as ViteUserConfig['plugins'],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'client',
					browser: {
						enabled: true,
						provider: playwright(
							process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
								? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } }
								: {}
						),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
