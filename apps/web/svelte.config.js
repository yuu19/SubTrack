import { appendFile, copyFile, rename } from 'node:fs/promises';
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const cloudflare = adapter();
const entrypoint = new URL('./.svelte-kit/cloudflare/_worker.js', import.meta.url);

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// Consult https://svelte.dev/docs/kit/integrations
	// for more information about preprocessors
	preprocess: vitePreprocess(),

	kit: {
		experimental: {
			instrumentation: {
				server: true
			},
			tracing: {
				server: true
			}
		},
		// adapter-auto only supports some environments, see https://svelte.dev/docs/kit/adapter-auto for a list.
		// If your environment is not supported, or you settled on a specific environment, switch out the adapter.
		// See https://svelte.dev/docs/kit/adapters for more information about adapters.
		adapter: {
			...cloudflare,
			async adapt(builder) {
				await cloudflare.adapt(builder);
				// Wrap the adapter output, not the source path that the adapter overwrites.
				await rename(entrypoint, new URL('./_sveltekit.js', entrypoint));
				await copyFile(new URL('./worker/mcp-transport.mjs', import.meta.url), entrypoint);
				await appendFile(new URL('./.assetsignore', entrypoint), '\n_sveltekit.js\n');
			}
		}
	}
};

export default config;
