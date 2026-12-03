import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
		const apiPackage = JSON.parse(await readFile(join(apiDir, 'package.json'), 'utf8'));
		assert.equal(apiPackage.dependencies['@sveltejs/kit'], undefined, 'API has no SvelteKit dependency');
		assert.equal(apiPackage.dependencies['sveltekit-superforms'], undefined, 'API has no Superforms dependency');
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
							CRON_ENABLED: 'false'
						}
					},
					{
						name: 'deny-test-egress',
						modules: true,
						script: 'export default { fetch: (request, env) => env.RECORD.fetch(request) }',
						serviceBindings: {
							RECORD: () => {
								attemptedEgress = true;
								return new Response('Unexpected external request', { status: 502 });
							}
						}
					}
				]
			});
			const d1 = await runtime.getD1Database('DB', apiConfig.name);
			for (const statement of schema) await d1.prepare(statement).run();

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
			assert.ok(cookie.length > 0, 'Set-Cookie survives the Worker-to-Worker boundary');
			await signup.body?.cancel();

			const signedIn = await request('/api/auth/get-session', { headers: { cookie } });
			assert.equal(signedIn.status, 200, 'session is readable through the same Web origin');
			assert.equal((await signedIn.json()).user?.email, email);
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
			assert.equal((await readNative.json()).subscription.serviceName, 'Worker Binding Subscription');
			const user = await d1.prepare('SELECT email FROM user WHERE email = ?').bind(email).first();
			assert.equal(user?.email, email, 'registration was persisted in the isolated D1 binding');
			assert.equal(attemptedEgress, false, 'test must not fetch any external service');
		} finally {
			try {
				await runtime?.dispose();
			} finally {
				await rm(sandbox, { recursive: true, force: true });
			}
		}
	}
);
