import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';

const root = process.env.MCP_STAGE_TEST_ROOT;
const schemaPath = process.env.MCP_STAGE_TEST_SCHEMA;
const origin = 'https://subtrack-mcp-staging-web.isolated-preview.workers.dev';
const web = 'subtrack-mcp-staging-web';
const api = 'subtrack-mcp-staging-api';

test('generated staging workers serve OAuth discovery but only expose read-only MCP routes', async () => {
	assert.ok(root && schemaPath);
	const [webSource, apiSource, schema] = await Promise.all([
		readFile(join(root, 'web', '_worker.js'), 'utf8'),
		readFile(join(root, 'api', 'staging-worker.js'), 'utf8'),
		readFile(schemaPath, 'utf8')
	]);
	const common = { compatibilityDate: '2025-11-30', compatibilityFlags: ['nodejs_compat'] };
	const runtime = new Miniflare({
		host: '127.0.0.1',
		workers: [
			{
				...common,
				name: web,
				modules: [{ type: 'ESModule', path: 'web.js', contents: webSource }],
				serviceBindings: {
					API: api,
					ASSETS: () => new Response(null, { status: 404 })
				}
			},
			{
				...common,
				name: api,
				modules: [{ type: 'ESModule', path: 'api.js', contents: apiSource }],
				d1Databases: { DB: 'stage-test-only' },
				kvNamespaces: { kv: 'stage-test-only' },
				outboundService: () => {
					throw new Error('Unexpected external network request');
				},
				bindings: {
					MCP_ENABLED: 'true',
					MCP_STAGING_MODE: 'true',
					MCP_STAGING_TEST_EMAIL: 'tester@example.test',
					GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
					GOOGLE_CLIENT_SECRET: 'synthetic-not-used',
					BETTER_AUTH_SECRET: 'staging-only-synthetic-test-secret-0123456789',
					BETTER_AUTH_URL: origin,
					MCP_ORIGIN: origin,
					MCP_CLIENT_ID: 'https://chatgpt.com/oauth/client.json',
					MCP_REDIRECT_URI: 'https://chatgpt.com/connector_platform_oauth_redirect'
				}
			}
		]
	});
	try {
		const d1 = await runtime.getD1Database('DB', api);
		for (const statement of schema.split('-- subtrack-stage-statement').map((s) => s.trim())) {
			await d1.prepare(statement).run();
		}
		const version = await d1.prepare('SELECT version FROM __subtrack_mcp_stage').first('version');
		assert.equal(version, 1);
		const get = (path, init) =>
			runtime.dispatchFetch(origin + path, { redirect: 'manual', ...init });
		const metadata = await get('/.well-known/oauth-protected-resource/api/mcp');
		assert.equal(metadata.status, 200);
		assert.equal((await metadata.json()).resource, origin + '/api/mcp');
		assert.equal((await get('/.well-known/oauth-authorization-server/api/auth')).status, 200);
		assert.equal((await get('/api/mcp')).status, 401);
		for (const path of [
			'/api/auth/sign-up/email',
			'/api/v1/subscriptions',
			'/api/stripe/checkout'
		]) {
			const response = await get(path, {
				method: 'POST',
				headers: { 'content-type': 'application/json', origin },
				body: '{}'
			});
			assert.equal(response.status, 404, path);
		}
	} finally {
		await runtime.dispose();
	}
});
