// The adapter generates this module during the Web build, before Wrangler bundles it.
// @ts-ignore Generated Cloudflare adapter entrypoint.
import web from '../.svelte-kit/cloudflare/_worker.js';

const machineOAuthPaths = new Set(['/api/auth/oauth2/token', '/api/auth/oauth2/revoke']);

export default {
	async fetch(request: Request, env: App.Platform['env'], context: ExecutionContext) {
		// These exact machine-token endpoints accept form-encoded POSTs without a
		// browser Origin. Leave SvelteKit's form CSRF guard on for every UI route.
		if (request.method !== 'POST' || !machineOAuthPaths.has(new URL(request.url).pathname)) {
			return web.fetch(request, env, context);
		}
		const headers = new Headers(request.headers);
		for (const name of [
			'cookie',
			'x-subtrack-web-path',
			'x-subtrack-local-origin',
			'sentry-trace',
			'baggage'
		]) {
			headers.delete(name);
		}
		const requestId = crypto.randomUUID();
		headers.set('x-subtrack-request-id', requestId);
		try {
			const response = await env.API.fetch(new Request(request, { headers, redirect: 'manual' }));
			const outgoing = new Headers(response.headers);
			outgoing.set('x-subtrack-request-id', requestId);
			outgoing.set('cache-control', 'no-store');
			return new Response(response.body, { status: response.status, headers: outgoing });
		} catch {
			return Response.json(
				{ error: 'service_unavailable' },
				{ status: 503, headers: { 'cache-control': 'no-store' } }
			);
		}
	}
};
