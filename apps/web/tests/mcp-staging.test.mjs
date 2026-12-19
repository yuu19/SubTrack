import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';

const root = process.env.MCP_STAGE_TEST_ROOT;
const schemaPath = process.env.MCP_STAGE_TEST_SCHEMA;
const origin = 'https://subtrack-mcp-staging-web.isolated-preview.workers.dev';
const web = 'subtrack-mcp-staging-web';
const api = 'subtrack-mcp-staging-api';

const secret = 'staging-only-synthetic-test-secret-0123456789';
const clientId = 'https://chatgpt.com/oauth/client.json';
const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const resource = origin + '/api/mcp';

for (const write of [false, true])
	test(`generated staging Workers enforce write flag: ${write}`, async () => {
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
					outboundService: (request) => {
						assert.equal(request.url, clientId, 'only synthetic CIMD is served');
						return Response.json({
							client_id: clientId,
							client_name: 'ChatGPT fixture',
							redirect_uris: [redirectUri],
							token_endpoint_auth_method: 'none',
							grant_types: ['authorization_code'],
							response_types: ['code']
						});
					},
					bindings: {
						MCP_ENABLED: 'true',
						MCP_WRITE_ENABLED: String(write),
						MCP_IMPORT_CLEANUP_ENABLED: 'true',
						MCP_STAGING_MODE: 'true',
						MCP_STAGING_TEST_EMAIL: 'tester@example.test',
						GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
						GOOGLE_CLIENT_SECRET: 'synthetic-not-used',
						BETTER_AUTH_SECRET: secret,
						BETTER_AUTH_URL: origin,
						MCP_ORIGIN: origin,
						MCP_CLIENT_ID: clientId,
						MCP_REDIRECT_URI: redirectUri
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
			const discovery = await metadata.json();
			assert.equal(discovery.resource, resource);
			assert.equal(discovery.scopes_supported.includes('mcp:create'), write);
			assert.equal((await get('/.well-known/oauth-authorization-server/api/auth')).status, 200);
			assert.equal((await get('/api/mcp')).status, 401);
			assert.equal((await get('/api/mcp/connection')).status, 401);
			// Simulate a provider refusal using Better Auth's real OAuth state. No
			// Google token endpoint is called in this test.
			const start = await get('/api/auth/sign-in/social', {
				method: 'POST',
				headers: { origin, 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/mcp-connect/settings',
					errorCallbackURL: '/mcp-connect/reconnect'
				})
			});
			assert.equal(start.status, 200);
			const google = new URL((await start.json()).url);
			assert.equal(google.origin, 'https://accounts.google.com');
			const callback = await get(
				'/api/auth/callback/google?' +
					new URLSearchParams({
						state: google.searchParams.get('state'),
						error: 'access_denied'
					}),
				{
					headers: {
						cookie: start.headers
							.getSetCookie()
							.map((cookie) => cookie.split(';')[0])
							.join('; ')
					}
				}
			);
			assert.equal(callback.status, 302);
			const recovery = new URL(callback.headers.get('location'), origin);
			assert.equal(recovery.pathname, '/mcp-connect/reconnect');
			const reconnect = await get(recovery.pathname + recovery.search, {
				headers: { accept: 'text/html', 'accept-language': 'ja' }
			});
			assert.equal(reconnect.status, 200);
			assert.equal(reconnect.headers.get('cache-control'), 'no-store');
			assert.match(await reconnect.text(), /ChatGPT側のSubTrackアプリから接続し直してください/);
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
			const missing = '01234567-1234-4abc-8abc-123456789012';
			assert.equal((await get('/api/mcp/import/' + missing)).status, write ? 401 : 404);
			if (!write) return;

			// Seed only a Google-equivalent verified account/session in this isolated D1.
			// The browser and token exchange below use the normal Worker entry points.
			const cookieToken = 'synthetic-session-only';
			const signature = createHmac('sha256', secret).update(cookieToken).digest('base64');
			const cookie =
				'__Secure-better-auth.session_token=' + encodeURIComponent(cookieToken + '.' + signature);
			await d1
				.prepare(
					"insert into user(id,name,email,email_verified) values('tester','Fixture','tester@example.test',1)"
				)
				.run();
			await d1
				.prepare(
					"insert into session(id,user_id,token,updated_at,expires_at) values('fixture-session','tester',?,?,?)"
				)
				.bind(cookieToken, Date.now(), Date.now() + 3_600_000)
				.run();
			const proof = 's'.repeat(64);
			const params = new URLSearchParams({
				client_id: clientId,
				redirect_uri: redirectUri,
				response_type: 'code',
				resource,
				scope: 'mcp:profile mcp:preview mcp:create',
				code_challenge_method: 'S256',
				code_challenge: createHash('sha256').update(proof).digest('base64url'),
				state: 'fixture-write'
			});
			const auth = await get('/api/auth/oauth2/authorize?' + params, {
				headers: { cookie, accept: 'text/html' }
			});
			assert.equal(auth.status, 302);
			const consent = new URL(auth.headers.get('location'), origin);
			assert.equal(consent.pathname, '/mcp-connect/consent');
			const js = (body) => ({
				method: 'POST',
				headers: { origin, cookie, 'content-type': 'application/json' },
				body: JSON.stringify(body)
			});
			const grant = await get(
				'/api/auth/oauth2/consent',
				js({ accept: true, oauth_query: consent.search.slice(1) })
			);
			assert.equal(grant.status, 200);
			const code = new URL((await grant.json()).url).searchParams.get('code');
			assert.ok(code);
			const exchange = await get('/api/auth/oauth2/token', {
				method: 'POST',
				body: new URLSearchParams({
					code,
					grant_type: 'authorization_code',
					code_verifier: proof,
					client_id: clientId,
					redirect_uri: redirectUri,
					resource
				})
			});
			assert.equal(exchange.status, 200);
			const { access_token: token } = await exchange.json();
			const readConnection = () => get('/api/mcp/connection', { headers: { cookie } });
			const connected = await readConnection();
			assert.equal(connected.headers.get('cache-control'), 'no-store');
			assert.deepEqual(await connected.json(), {
				status: 'connected',
				permissions: ['mcp:profile', 'mcp:preview', 'mcp:create']
			});
			const settings = await get('/mcp-connect/settings', {
				headers: { accept: 'text/html', cookie, 'accept-language': 'ja' }
			});
			assert.equal(settings.status, 200);
			assert.match(await settings.text(), /連携設定/);
			const call = async (name, args) => {
				const response = await get('/api/mcp', {
					method: 'POST',
					headers: {
						authorization: 'Bearer ' + token,
						'mcp-protocol-version': '2026-07-28',
						'mcp-method': 'tools/call',
						'mcp-name': name,
						accept: 'application/json, text/event-stream',
						'content-type': 'application/json'
					},
					body: JSON.stringify({
						jsonrpc: '2.0',
						id: 1,
						method: 'tools/call',
						params: {
							name,
							arguments: args,
							_meta: {
								'io.modelcontextprotocol/protocolVersion': '2026-07-28',
								'io.modelcontextprotocol/clientInfo': { name: 'staging-fixture', version: '1.0.0' },
								'io.modelcontextprotocol/clientCapabilities': {}
							}
						}
					})
				});
				assert.equal(response.status, 200);
				const body = await response.text();
				const payload = body.startsWith('{')
					? JSON.parse(body)
					: JSON.parse(
							body
								.split('\n')
								.find((line) => line.startsWith('data: '))
								.slice(6)
						);
				return payload.result?.structuredContent;
			};
			const reply = await call('prepare_subscription_import', {
				subscriptions: [
					{ serviceName: 'Fixture Stream', amount: 1000, currency: 'JPY', cycle: 'monthly' }
				]
			});
			assert.equal(reply.candidates[0].status, 'needs_confirmation');
			assert.ok(reply?.batchId, JSON.stringify(reply));
			const page = await get(new URL(reply.approvalUrl).pathname, {
				headers: { cookie, accept: 'text/html', 'accept-language': 'ja' }
			});
			assert.equal(page.status, 200);
			assert.match(await page.text(), /契約登録の承認/);
			const batchId = reply.batchId;
			assert.equal((await call('create_subscriptions', { batchId })).status, 'approval_required');
			const edited = {
				serviceName: 'Fixture Stream',
				amount: 1000,
				currency: 'JPY',
				cycle: 'monthly',
				billingDay: 15,
				nextBillingDate: '2099-01-15'
			};
			const approval = js({ candidates: [{ id: 1, input: edited }] });
			assert.equal((await get('/api/mcp/import/' + batchId, approval)).status, 204);
			const created = await call('create_subscriptions', { batchId });
			assert.equal(created.results?.[0]?.status, 'created', JSON.stringify(created));
			assert.deepEqual(await call('create_subscriptions', { batchId }), created);
			const results = await get('/api/mcp/import/' + batchId, { headers: { cookie } });
			assert.equal(results.status, 200);
			assert.deepEqual((await results.json()).results, [{ id: 1, status: 'saved' }]);
			const revisited = await get(new URL(reply.approvalUrl).pathname, {
				headers: { cookie, accept: 'text/html', 'accept-language': 'ja' }
			});
			assert.equal(revisited.status, 200);
			assert.match(await revisited.text(), /1件中1件が登録済み/);
			assert.equal(
				await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
				1
			);
			const pending = await call('prepare_subscription_import', {
				subscriptions: [
					{
						serviceName: 'Pending fixture',
						amount: 300,
						currency: 'JPY',
						cycle: 'monthly',
						billingDay: 15,
						nextBillingDate: '2099-01-15'
					}
				]
			});
			assert.ok(pending.batchId);
			assert.equal(
				(await get('/api/mcp/import/' + pending.batchId, js({ candidateIds: [1] }))).status,
				204
			);
			assert.equal((await get('/api/mcp/disconnect', js({}))).status, 204);
			assert.deepEqual(await (await readConnection()).json(), { status: 'disconnected' });
			assert.equal(
				(await get('/api/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token } }))
					.status,
				401
			);
			assert.equal(await d1.prepare('select count(*) as n from mcp_import_batch').first('n'), 0);
			assert.deepEqual(
				await d1.prepare('select id, service_name from tracked_subscription').first(),
				{
					id: created.results[0].subscriptionId,
					service_name: 'Fixture Stream'
				}
			);
		} finally {
			await runtime.dispose();
		}
	});
