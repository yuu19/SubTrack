import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createECDH, createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';

const webDir = fileURLToPath(new URL('..', import.meta.url));
const apiDir = fileURLToPath(new URL('../../api', import.meta.url));
const origin = 'https://subtrack.example.test';
const email = 'worker-binding@example.test';
const mcpClient = 'https://chatgpt.com/oauth/client.json';
const mcpCallback = 'https://chatgpt.com/connector_platform_oauth_redirect';
const pushGateway = 'https://fcm.googleapis.com/fcm/send/subtrack-local-worker-1';

function makeBrowserKeys() {
	const key = createECDH('prime256v1');
	key.generateKeys();
	return key;
}

function pushFixture(endpoint) {
	return {
		endpoint,
		keys: {
			p256dh: makeBrowserKeys().getPublicKey().toString('base64url'),
			auth: randomBytes(16).toString('base64url')
		},
		expirationTime: null
	};
}

const readBundle = async (path) => {
	try {
		return await readFile(path, 'utf8');
	} catch (error) {
		throw new Error('Build both Workers with pnpm build and the Web Wrangler dry-run first.', {
			cause: error
		});
	}
};

async function schemaFixture(directory) {
	// Provision schema from the same Drizzle model as browser E2E. Never load any
	// remote credentials or existing database. Only DDL is copied into in-memory D1.
	const databasePath = join(directory, 'schema.sqlite');
	execFileSync(
		process.execPath,
		[join(apiDir, 'node_modules', 'drizzle-kit', 'bin.cjs'), 'push', '--force'],
		{
			cwd: apiDir,
			env: {
				PATH: process.env.PATH,
				HOME: directory,
				CI: 'true',
				NODE_ENV: 'test',
				E2E_DB_PATH: databasePath
			},
			stdio: ['ignore', 'pipe', 'pipe']
		}
	);
	const fixture = new Database(databasePath, { readonly: true, fileMustExist: true });
	try {
		return fixture
			.prepare(
				`SELECT sql FROM sqlite_schema
				WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
				ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END`
			)
			.all()
			.map(({ sql }) => sql);
	} finally {
		fixture.close();
	}
}

function worker(config, modulePath, contents) {
	return {
		name: config.name,
		compatibilityDate: config.compatibility_date,
		compatibilityFlags: config.compatibility_flags,
		// These are the final standalone Wrangler bundles. Give each a local module
		// identifier so Miniflare doesn't crawl dynamic imports from dependencies.
		modules: [{ type: 'ESModule', path: modulePath, contents }],
		outboundService: 'deny-test-egress'
	};
}

test(
	'built Web forwards requests to the private Hono Worker with authenticated D1 state',
	{
		timeout: 90_000
	},
	async () => {
		const webConfig = unstable_readConfig({ config: join(webDir, 'wrangler.toml') });
		const apiConfig = unstable_readConfig({ config: join(apiDir, 'wrangler.toml') });
		assert.equal(
			webConfig.services.find(({ binding }) => binding === 'API')?.service,
			apiConfig.name
		);
		assert.deepEqual(webConfig.d1_databases, [], 'only the API Worker owns D1');
		assert.deepEqual(webConfig.kv_namespaces, [], 'only the API Worker owns maintenance KV');
		const apiPackage = JSON.parse(await readFile(join(apiDir, 'package.json'), 'utf8'));
		assert.equal(
			apiPackage.dependencies['@sveltejs/kit'],
			undefined,
			'API has no SvelteKit dependency'
		);
		assert.equal(
			apiPackage.dependencies['sveltekit-superforms'],
			undefined,
			'API has no Superforms dependency'
		);
		assert.equal(apiConfig.workers_dev, false, 'API Worker has no public workers.dev route');
		assert.equal(apiConfig.preview_urls, false, 'API Worker has no public preview route');
		assert.ok(!apiConfig.route && !apiConfig.routes?.length, 'API Worker has no public route');

		const webBundleDir = resolve(
			process.env.SUBTRACK_TEST_WEB_BUNDLE_DIR ?? join(webDir, '.tmp', 'worker-bindings-web')
		);
		const [webSource, apiSource, sitemap] = await Promise.all([
			readBundle(join(webBundleDir, '_worker.js')),
			readBundle(join(apiDir, 'dist', 'index.js')),
			readFile(join(webDir, '.svelte-kit', 'cloudflare', 'sitemap.xml'))
		]);
		const sandbox = await mkdtemp(join(tmpdir(), 'subtrack-worker-binding-'));
		let runtime;
		try {
			const schema = await schemaFixture(sandbox);
			let attemptedEgress = false;
			const mockPushRequests = [];
			const vapid = makeBrowserKeys();
			const privateKey = vapid.getPrivateKey();
			const paddedPrivateKey = Buffer.concat([Buffer.alloc(32 - privateKey.length), privateKey]);
			runtime = new Miniflare({
				host: '127.0.0.1',
				workers: [
					{
						...worker(webConfig, 'web.js', webSource),
						serviceBindings: {
							...Object.fromEntries(
								webConfig.services.map(({ binding, service }) => [binding, service])
							),
							// Use the exact generated sitemap; this smoke test doesn't exercise
							// Wrangler's CDN asset pipeline or asset-cache configuration.
							[webConfig.assets.binding]: (request) =>
								new URL(request.url).pathname === '/sitemap.xml'
									? new Response(sitemap, { headers: { 'content-type': 'application/xml' } })
									: new Response('Not found', { status: 404 })
						}
					},
					{
						...worker(apiConfig, 'api.js', apiSource),
						d1Databases: Object.fromEntries(
							apiConfig.d1_databases.map(({ binding }) => [binding, `isolated-ci-d1-${binding}`])
						),
						r2Buckets: Object.fromEntries(
							apiConfig.r2_buckets.map(({ binding }) => [binding, `isolated-ci-r2-${binding}`])
						),
						kvNamespaces: Object.fromEntries(
							apiConfig.kv_namespaces.map(({ binding }) => [binding, `isolated-ci-kv-${binding}`])
						),
						bindings: {
							BETTER_AUTH_URL: origin,
							BETTER_AUTH_SECRET: 'isolated-worker-binding-test-secret-0123456789',
							E2E_AUTH_DISABLE_STRIPE: 'true',
							GOOGLE_CLIENT_ID: 'synthetic',
							GOOGLE_CLIENT_SECRET: 'synthetic',
							CRON_ENABLED: 'false',
							MCP_ENABLED: 'true',
							MCP_ORIGIN: origin,
							MCP_CLIENT_ID: mcpClient,
							MCP_REDIRECT_URI: mcpCallback,
							PUSH_CRON_SECRET: 'isolated-worker-binding-dispatch-secret',
							VAPID_SUBJECT: 'mailto:test@example.test',
							VAPID_PUBLIC_KEY: vapid.getPublicKey().toString('base64url'),
							VAPID_PRIVATE_KEY: paddedPrivateKey.toString('base64url')
						}
					},
					{
						name: 'deny-test-egress',
						modules: true,
						script: 'export default { fetch: (request, env) => env.RECORD.fetch(request) }',
						serviceBindings: {
							RECORD: async (request) => {
								if (request.url === mcpClient && request.method === 'GET')
									return Response.json({
										client_id: mcpClient,
										client_name: 'ChatGPT',
										redirect_uris: [mcpCallback],
										token_endpoint_auth_method: 'private_key_jwt',
									token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
									grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
									response_types: ['code'],
									token_endpoint_auth_signing_alg: 'RS256',
									jwks_uri: 'https://chatgpt.com/oauth/jwks.json'
									});
								if (request.url === pushGateway && request.method === 'POST') {
									mockPushRequests.push({
										ttl: request.headers.get('ttl'),
										encryptedBytes: (await request.arrayBuffer()).byteLength
									});
									return new Response(null, { status: 201 });
								}
								attemptedEgress = true;
								return new Response('Unexpected external request', { status: 502 });
							}
						}
					}
				]
			});
			const d1 = await runtime.getD1Database('DB', apiConfig.name);
			for (const statement of schema) {
				if (!/CREATE (?:TABLE|(?:UNIQUE )?INDEX) ["`]?oauth_/.test(statement))
					await d1.prepare(statement).run();
			}
			const migration = await readFile(
				join(apiDir, 'migrations', '0033_readonly_mcp_oauth.sql'),
				'utf8'
			);
			for (const statement of migration.split('--> statement-breakpoint'))
				await d1.prepare(statement.trim()).run();

			const request = (path, init) =>
				runtime.dispatchFetch(origin + path, { ...init, redirect: 'manual' });
			for (const path of ['/ja', '/en', '/sitemap.xml']) {
				const response = await request(path);
				assert.equal(response.status, 200, path);
				await response.body?.cancel();
			}
			const anonymousSession = await request('/api/auth/get-session');
			assert.equal(anonymousSession.status, 200, 'Web proxies the Better Auth path');
			assert.equal(await anonymousSession.json(), null);
			assert.equal((await request('/_subtrack/context')).status, 404, 'private RPC is not public');
			assert.equal((await request('/ja/subscriptions')).status, 303, 'anonymous SSR redirects');
			const unsignedNative = await request('/api/v1/subscriptions');
			assert.equal(unsignedNative.status, 401, 'native JSON API denies an anonymous request');
			assert.equal(typeof (await unsignedNative.json()).error.code, 'string');

			const signup = await request('/api/auth/sign-up/email', {
				method: 'POST',
				headers: { origin, 'content-type': 'application/json' },
				body: JSON.stringify({
					name: 'Worker Binding Fixture',
					email,
					password: 'isolated-working-password-1'
				})
			});
			assert.equal(signup.status, 200, 'Web forwards a real sign-up to Better Auth and D1');
			const cookie = signup.headers
				.getSetCookie()
				.map((value) => value.split(';', 1)[0])
				.join('; ');
			const mcpResource = origin + '/api/mcp';
			const resourceMeta = await request('/.well-known/oauth-protected-resource/api/mcp');
			assert.equal(resourceMeta.status, 200, 'well-known URL kept outside locale redirects');
			assert.equal((await resourceMeta.json()).resource, mcpResource);
			const mcpAuth = await request('/.well-known/oauth-authorization-server/api/auth');
			const mcpAuthMetadata = await mcpAuth.json();
			assert.equal(mcpAuthMetadata.issuer, origin + '/api/auth');
			assert.deepEqual(mcpAuthMetadata.token_endpoint_auth_methods_supported, ['none']);
			assert.equal((await request('/api/mcp', { method: 'POST' })).status, 401);
			const proof = 'v'.repeat(64);
			const params = new URLSearchParams({
				client_id: mcpClient,
				redirect_uri: mcpCallback,
				resource: mcpResource,
				response_type: 'code',
				state: 'isolated-test-state',
				scope: 'mcp:profile mcp:preview',
				code_challenge: createHash('sha256').update(proof).digest('base64url'),
				code_challenge_method: 'S256'
			});
			const mcpAuthorize = await request('/api/auth/oauth2/authorize?' + params, {
				headers: { cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate' }
			});
			assert.equal(mcpAuthorize.status, 302);
			const consentUrl = new URL(mcpAuthorize.headers.get('location') ?? '/', origin);
			assert.equal(consentUrl.pathname, '/mcp-connect/consent');
			for (const [locale, copy] of [
				['en', 'Allow access'],
				['ja', '連携を許可']
			]) {
				const page = await request(consentUrl.pathname + consentUrl.search, {
					headers: { cookie, 'accept-language': locale, accept: 'text/html' }
				});
				assert.equal(page.status, 200);
				assert.equal(page.headers.get('cache-control'), 'no-store');
				assert.ok((await page.text()).includes(copy));
			}
			const consentRes = await request('/api/auth/oauth2/consent', {
				method: 'POST',
				headers: { origin, cookie, 'content-type': 'application/json' },
				body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) })
			});
			assert.equal(consentRes.status, 200);
			const callback = new URL((await consentRes.json()).url);
			assert.equal(callback.searchParams.get('state'), 'isolated-test-state');
			const tokenRes = await request('/api/auth/oauth2/token', {
				method: 'POST',
				body: new URLSearchParams({
					grant_type: 'authorization_code',
					client_id: mcpClient,
					redirect_uri: mcpCallback,
					resource: mcpResource,
					code: callback.searchParams.get('code'),
					code_verifier: proof
				})
			});
			assert.equal(tokenRes.status, 200, tokenRes.ok ? '' : await tokenRes.text());
			const { access_token } = await tokenRes.json();
			assert.ok(access_token);
			const rpc = (method, params) =>
				request('/api/mcp', {
					method: 'POST',
					headers: {
						authorization: 'Bearer ' + access_token,
						'mcp-protocol-version': '2026-07-28',
						'mcp-method': method,
						...(params.name ? { 'mcp-name': params.name } : {}),
						accept: 'application/json, text/event-stream',
						'content-type': 'application/json'
					},
					body: JSON.stringify({
						jsonrpc: '2.0',
						id: 1,
						method,
						params: {
							...params,
							_meta: {
								'io.modelcontextprotocol/protocolVersion': '2026-07-28',
								'io.modelcontextprotocol/clientInfo': { name: 'workerd-fixture', version: '1.0.0' },
								'io.modelcontextprotocol/clientCapabilities': {}
							}
						}
					})
				});
			const profile = await rpc('tools/call', { name: 'get_profile', arguments: {} });
			assert.equal(profile.status, 200, profile.ok ? '' : await profile.text());
			assert.match(await profile.text(), /worker-binding@example\.test/);
			assert.equal(
				(await request('/api/mcp/disconnect', { method: 'POST', headers: { origin, cookie } }))
					.status,
				204
			);
			assert.equal((await rpc('tools/list', {})).status, 401);

			assert.ok(cookie.length > 0, 'Set-Cookie survives the Worker-to-Worker boundary');
			await signup.body?.cancel();

			const signedIn = await request('/api/auth/get-session', { headers: { cookie } });
			assert.equal(signedIn.status, 200, 'session is readable through the same Web origin');
			const signedInUser = (await signedIn.json()).user;
			assert.equal(signedInUser?.email, email);
			const signedInPage = await request('/ja/subscriptions', {
				headers: { cookie, accept: 'text/html' }
			});
			assert.equal(signedInPage.status, 200, 'SSR resolves through private RPC and isolated D1');
			await signedInPage.body?.cancel();
			const nativeCreate = await request('/api/v1/subscriptions', {
				method: 'POST',
				headers: { cookie, origin, 'content-type': 'application/json' },
				body: JSON.stringify({
					serviceName: 'Worker Binding Subscription',
					amount: 1234,
					cycle: 'monthly',
					firstScheduledBillingDate: '2026-02-01'
				})
			});
			assert.equal(nativeCreate.status, 201, 'native JSON creates through the real Worker binding');
			const location = nativeCreate.headers.get('location');
			assert.match(location, /^\/api\/v1\/subscriptions\/\d+$/);
			await nativeCreate.body?.cancel();
			const readNative = await request(location, { headers: { cookie } });
			assert.equal(readNative.status, 200);
			assert.equal(
				(await readNative.json()).subscription.serviceName,
				'Worker Binding Subscription'
			);
			const user = await d1.prepare('SELECT email FROM user WHERE email = ?').bind(email).first();
			assert.equal(user?.email, email, 'registration was persisted in the isolated D1 binding');
			// Exercise two independently authenticated callers contending for the same
			// last Free slot through the real Web/Native Worker service binding.
			const quotaCredentials = {
				email: 'worker-quota@example.test',
				password: 'isolated-working-password-2'
			};
			const jsonInit = (body, session) => ({
				method: 'POST',
				headers: {
					origin,
					'content-type': 'application/json',
					...(session ? { cookie: session } : {})
				},
				body: JSON.stringify(body)
			});
			// Exact local gateway route only; all other Worker egress is denied below.
			const sendTestPush = '/api/notifications/test';
			const pushSubscriptions = '/api/push-subscriptions';
			const first = pushFixture(pushGateway);
			const second = pushFixture('https://fcm.googleapis.com/fcm/send/subtrack-local-worker-2');
			const expectedUserId = signedInUser.id;
			const register = (subscription) =>
				request(pushSubscriptions, jsonInit({ ...subscription, expectedUserId }, cookie));
			const registration = await register(first);
			assert.equal(registration.status, 200);
			const { deviceId: firstDeviceId } = await registration.json();
			assert.equal((await register(second)).status, 200);
			const statusFor = (subscription) =>
				request(
					pushSubscriptions + '/status',
					jsonInit({ ...subscription, expectedUserId }, cookie)
				);
			const firstStatus = await (await statusFor(first)).json();
			assert.equal(firstStatus.currentDeviceId, firstDeviceId);
			assert.equal(firstStatus.devices.length, 2);
			assert.ok(!JSON.stringify(firstStatus).includes(pushGateway), 'does not reveal endpoints');
			const browserWithoutSubscription = await (await statusFor({})).json();
			assert.equal(browserWithoutSubscription.currentDeviceId, null);
			assert.equal(browserWithoutSubscription.devices.length, 2);
			assert.equal(
				(
					await d1
						.prepare('SELECT notification_method FROM user WHERE id = ?')
						.bind(expectedUserId)
						.first()
				).notification_method,
				'email',
				'registering/reconciling a device never enables account-level Push'
			);
			const testRequests = await Promise.all(
				Array.from({ length: 6 }, () =>
					request(sendTestPush, jsonInit({ deviceId: firstDeviceId, expectedUserId }, cookie))
				)
			);
			assert.deepEqual(
				testRequests.map((response) => response.status).sort(),
				[202, 429, 429, 429, 429, 429]
			);
			const accepted = await testRequests.find((response) => response.status === 202).json();
			assert.equal(accepted.state, 'accepted');
			assert.equal(
				accepted.testId,
				undefined,
				'receipt is sent only in the encrypted notification'
			);
			assert.equal(mockPushRequests.length, 1, 'parallel submissions only send once');
			assert.equal(mockPushRequests[0].ttl, '600');
			assert.ok(mockPushRequests[0].encryptedBytes > 0);
			for (const result of testRequests) if (!result.bodyUsed) await result.body?.cancel();
			assert.equal(
				(
					await d1
						.prepare(
							'SELECT count(*) AS n FROM push_notification_test WHERE user_id = ? AND confirmed_at IS NULL'
						)
						.bind(expectedUserId)
						.first()
				).n,
				1,
				'gateway acceptance is not receipt acknowledgement'
			);
			const enableAccount = await request(
				'/api/user-config',
				jsonInit({ notificationMethod: 'both', expectedUserId }, cookie)
			);
			assert.equal(enableAccount.status, 200);
			const removeFirstDevice = await request(pushSubscriptions, {
				...jsonInit({ deviceId: firstDeviceId, expectedUserId }, cookie),
				method: 'DELETE'
			});
			assert.equal(removeFirstDevice.status, 200);
			assert.equal((await (await statusFor(first)).json()).currentDeviceId, null);
			const remaining = await (await statusFor(second)).json();
			assert.equal(remaining.devices.length, 1);
			assert.equal(remaining.currentDeviceId, remaining.devices[0].id);
			assert.equal(
				(
					await d1
						.prepare('SELECT notification_method FROM user WHERE id = ?')
						.bind(expectedUserId)
						.first()
				).notification_method,
				'both',
				'removing one device does not change the account-wide channel'
			);
			const sessionCookie = (response) =>
				response.headers
					.getSetCookie()
					.map((value) => value.split(';', 1)[0])
					.join('; ');
			const quotaSignup = await request(
				'/api/auth/sign-up/email',
				jsonInit({
					name: 'Worker Quota Fixture',
					...quotaCredentials
				})
			);
			assert.equal(quotaSignup.status, 200);
			const createSession = sessionCookie(quotaSignup);
			assert.ok(createSession);
			await quotaSignup.body?.cancel();
			const quotaSignin = await request('/api/auth/sign-in/email', jsonInit(quotaCredentials));
			assert.equal(quotaSignin.status, 200);
			const reactivateSession = sessionCookie(quotaSignin);
			assert.ok(reactivateSession);
			assert.notEqual(createSession, reactivateSession);
			await quotaSignin.body?.cancel();

			const createQuotaSubscription = (serviceName) =>
				request(
					'/api/v1/subscriptions',
					jsonInit(
						{
							serviceName,
							amount: 1234,
							cycle: 'monthly',
							firstScheduledBillingDate: '2026-02-01'
						},
						createSession
					)
				);
			const pending = await createQuotaSubscription('Previously canceled');
			assert.equal(pending.status, 201);
			const pendingPath = pending.headers.get('location');
			assert.match(pendingPath ?? '', /^\/api\/v1\/subscriptions\/\d+$/);
			await pending.body?.cancel();
			const cancel = await request(pendingPath + '/cancel', {
				method: 'POST',
				headers: { cookie: createSession, origin }
			});
			assert.equal(cancel.status, 200);
			await cancel.body?.cancel();
			for (let index = 0; index < 4; index++) {
				const seeded = await createQuotaSubscription(`Initial subscription ${index}`);
				assert.equal(seeded.status, 201);
				await seeded.body?.cancel();
			}

			const contenders = await Promise.all([
				createQuotaSubscription('Contending creation'),
				request(pendingPath + '/reactivate', {
					method: 'POST',
					headers: { cookie: reactivateSession, origin }
				})
			]);
			assert.equal(contenders.filter((response) => response.ok).length, 1);
			assert.ok([201, 403].includes(contenders[0].status), 'create returns 201 or 403');
			assert.ok([200, 403].includes(contenders[1].status), 'reactivate returns 200 or 403');
			for (const response of contenders) {
				if (response.ok) await response.body?.cancel();
				else assert.equal((await response.json()).error.code, 'free_limit_reached');
			}
			const quotaList = await request('/api/v1/subscriptions', {
				headers: { cookie: createSession }
			});
			assert.equal(quotaList.status, 200);
			const quotaRows = (await quotaList.json()).subscriptions;
			assert.equal(quotaRows.filter((row) => row.status === 'active').length, 5);
			assert.equal(quotaRows.length, contenders[0].ok ? 6 : 5);

			const kv = await runtime.getKVNamespace('kv', apiConfig.name);
			const setMaintenance = (config) => kv.put('maintenance', JSON.stringify(config));
			const assertMaintenanceHeaders = (response, locale) => {
				assert.equal(response.status, 503);
				assert.equal(response.headers.get('cache-control'), 'no-store');
				assert.equal(response.headers.get('x-subtrack-maintenance'), 'true');
				assert.equal(response.headers.get('content-language'), locale);
				assert.match(response.headers.get('retry-after') ?? '', /^\d+$/);
			};

			const resumeAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
			await setMaintenance({ mode: 'app', pauseBackground: false, resumeAt });

			for (const [path, headers] of [
				['/ja', {}],
				['/en', { cookie, accept: 'text/html' }]
			]) {
				const response = await request(path, { headers });
				assert.equal(
					response.status,
					200,
					'app mode preserves public pages even with a session cookie'
				);
				assert.equal(response.headers.get('cache-control'), 'no-store');
				await response.body?.cancel();
			}

			const blockedPage = await request('/ja/subscriptions', {
				headers: { cookie, accept: 'text/html' }
			});
			assertMaintenanceHeaders(blockedPage, 'ja');
			assert.match(blockedPage.headers.get('content-type') ?? '', /^text\/html/);
			assert.match(await blockedPage.text(), /ただいまメンテナンス中です/);

			for (const [path, native] of [
				['/api/auth/get-session', false],
				['/api/v1/subscriptions', true]
			]) {
				const response = await request(path, {
					headers: { cookie, 'accept-language': 'en' }
				});
				assertMaintenanceHeaders(response, 'en');
				assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
				const body = await response.json();
				assert.deepEqual(native ? body.error : body, {
					code: 'maintenance',
					message: 'SubTrack is undergoing maintenance',
					resumeAt
				});
			}

			const dispatchInit = { method: 'POST', headers: { 'accept-language': 'en' } };
			const dispatchUnpaused = await request('/api/notifications/dispatch', dispatchInit);
			assert.equal(
				dispatchUnpaused.status,
				401,
				'unpaused background route still checks authorization'
			);
			await dispatchUnpaused.body?.cancel();

			await setMaintenance({ mode: 'all', pauseBackground: true });
			const blockedPublicPage = await request('/en', { headers: { accept: 'text/html' } });
			assertMaintenanceHeaders(blockedPublicPage, 'en');
			assert.match(await blockedPublicPage.text(), /SubTrack is undergoing maintenance/);
			const sitemapDuringMaintenance = await request('/sitemap.xml');
			assert.equal(sitemapDuringMaintenance.status, 200, 'all mode preserves the sitemap');
			await sitemapDuringMaintenance.body?.cancel();
			const privateMaintenance = await request('/_subtrack/maintenance');
			assert.equal(privateMaintenance.status, 404, 'maintenance RPC stays private');
			await privateMaintenance.body?.cancel();
			const dispatchPaused = await request('/api/notifications/dispatch', dispatchInit);
			assertMaintenanceHeaders(dispatchPaused, 'en');
			assert.equal((await dispatchPaused.json()).code, 'maintenance');

			// An invalid settings record must not silently reopen the public app or JSON API.
			await kv.put('maintenance', '{invalid JSON');
			const invalidSettings = await request('/api/v1/subscriptions', {
				headers: { cookie, 'accept-language': 'en' }
			});
			assertMaintenanceHeaders(invalidSettings, 'en');
			await invalidSettings.body?.cancel();

			await setMaintenance({ mode: 'off' });
			const sessionAfterMaintenance = await request('/api/auth/get-session', {
				headers: { cookie }
			});
			assert.equal(sessionAfterMaintenance.status, 200);
			assert.equal(
				(await sessionAfterMaintenance.json()).user?.email,
				email,
				'off restores the same session'
			);
			assert.equal(
				attemptedEgress,
				false,
				'all outbound requests other than the isolated push gateway stub are denied'
			);
		} finally {
			try {
				await runtime?.dispose();
			} finally {
				await rm(sandbox, { recursive: true, force: true });
			}
		}
	}
);
