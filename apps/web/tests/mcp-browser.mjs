import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { launch } from '@e2e-dev/core';
import { web } from '@e2e-dev/web/engine';
import { exploreRegistration } from './mcp-explore-registration.mjs';

const output = 'test-results/mcp';
export const scenarios =
	process.env.MCP_BROWSER === 'explore'
		? [{ name: 'explore', count: 5 }]
		: process.env.MCP_BROWSER === 'bridge-http'
			? [{ name: 'explore-bridge-http', count: 5 }]
			: [
					{ name: 'staging-rehearsal' },
					{ name: 'review', count: 5, saved: 4 },
					{ name: 'explore-bridge', count: 5, saved: 4, mobile: true },
					{ name: 'explore-bridge-http', count: 5 },
					{ name: 'slow-approval', count: 1, saved: 1 },
					{ name: 'lost-response', count: 1, saved: 1 },
					{ name: 'free-partial', existing: 4, count: 4, saved: 1 },
					{ name: 'free-full', existing: 5, count: 4, saved: 0 },
					{ name: 'premium', existing: 5, premium: true, count: 4, saved: 4 },
					{ name: 'bulk', premium: true, count: 20, saved: 20, mobile: true },
					{ name: 'english', count: 1, saved: 1, en: true, mobile: true }
				];

function candidates(count) {
	const items = Array.from({ length: count }, (_, i) => ({
		serviceName: 'Sample ' + (i + 1),
		amount: 1000 + i,
		currency: 'JPY',
		cycle: 'monthly',
		billingDay: 15,
		nextBillingDate: '2099-01-15'
	}));
	if (count === 5) {
		['TestFlix', 'TestMusic', 'TestCloud', 'TestAI', 'TestStorage'].forEach(
			(name, i) => (items[i].serviceName = name)
		);
		const now = new Date();
		const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
		Object.assign(items[1], {
			billingDay: undefined,
			nextBillingDate: undefined,
			lastPaymentDate: last.toISOString().slice(0, 10)
		});
		items[2].cycle = 'yearly';
		delete items[3].amount;
	}
	return items;
}

// Only expose this batch and its staging actions on a random loopback port.
// The signed cookie stays in Node, including during model-driven exploration.
async function serve({ get, cookie, origin }, path, lang, { slowScripts, approval, bridge } = {}) {
	const endpoint = path.replace('/mcp-connect/', '/api/mcp/');
	const types = {
		'.js': 'text/javascript',
		'.css': 'text/css',
		'.woff2': 'font/woff2',
		'.json': 'application/json'
	};
	const server = createServer(async (req, res) => {
		try {
			// Chromium can transparently retry a dropped request on a reused socket.
			// Give the lost-response POST a fresh connection to isolate UI retries.
			if (approval?.disconnect) res.setHeader('Connection', 'close');
			const local = 'http://127.0.0.1:' + server.address().port;
			if (
				req.headers.host !== new URL(local).host ||
				(req.method === 'POST' && req.headers.origin !== local)
			)
				return res.writeHead(403).end();
			const { pathname: route, search } = new URL(req.url, local);
			// Keep the PWA from prefetching the entire app during each isolated test.
			if (route === '/service-worker.js')
				return res
					.writeHead(200, { 'content-type': 'text/javascript' })
					.end('// No offline cache in MCP tests');
			if (route === '/favicon.png')
				return res
					.writeHead(200, { 'content-type': 'image/png' })
					.end(await readFile('.svelte-kit/cloudflare/favicon.png'));
			if (route === '/') return res.writeHead(302, { location: path }).end();
			if (/^\/_app\/[\w./-]+$/.test(route) && types[extname(route)]) {
				// SSR buttons can appear before the client-side handlers are ready.
				if (slowScripts && route.endsWith('.js')) {
					await new Promise((resolve) => setTimeout(resolve, 350));
				}
				const bytes = await readFile(join('.svelte-kit/cloudflare', route));
				return res.writeHead(200, { 'content-type': types[extname(route)] }).end(bytes);
			}
			// Client navigation loads page data separately from the initial HTML.
			const pageData =
				req.method === 'GET' &&
				[path + '/__data.json', '/mcp-connect/settings/__data.json'].includes(route);
			if (
				!pageData &&
				![
					path,
					endpoint,
					'/mcp-connect/settings',
					'/api/mcp/connection',
					'/api/mcp/disconnect'
				].includes(route)
			)
				return res.writeHead(404).end();
			// Exploration cannot visit connection settings or disconnect the fixture.
			if (bridge && ![path, endpoint, path + '/__data.json'].includes(route))
				return res.writeHead(404).end();
			if (bridge && !(req.method === 'GET' || (req.method === 'POST' && route === endpoint)))
				return res.writeHead(405).end();
			const resultsRead = bridge && req.method === 'GET' && (route === path || pageData);
			const readState = resultsRead ? await bridge.beforeResultsRead() : null;
			const submitting = approval && req.method === 'POST' && route === endpoint;
			if (submitting) approval.posts++;
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const response = await get(pageData ? route + search : route, {
				method: req.method,
				headers: {
					origin,
					cookie,
					accept: req.headers.accept ?? '*/*',
					'accept-language': lang,
					'content-type': req.headers['content-type'] ?? 'application/json'
				},
				body: chunks.length ? Buffer.concat(chunks) : undefined
			});
			if (submitting && response.status === 204) {
				// Lose only the response, after the Worker has committed the approval.
				if (approval.disconnect) return res.destroy();
				server.emit('approval-pending');
				await approval.release.promise;
			}
			res
				.writeHead(response.status, {
					'content-type': response.headers.get('content-type') ?? 'text/plain',
					'cache-control': 'no-store'
				})
				.end(Buffer.from(await response.arrayBuffer()));
			if (bridge && req.method === 'POST' && route === endpoint) bridge.approved(response.status);
			if (resultsRead) bridge.afterResultsRead(response.status, readState);
		} catch (error) {
			console.error(error);
			res.writeHead(500).end();
		}
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	return server;
}

export async function runBrowser(scenario, fixture) {
	const { name, count, saved, existing = 0, en, mobile, premium } = scenario;
	const { d1, call } = fixture;
	await mkdir(output, { recursive: true });
	for (let i = 0; i < existing; i++)
		await d1
			.prepare(
				"insert into tracked_subscription(user_id,service_name,billing_interval_months,amount,first_scheduled_billing_date,billing_day,tags) values('tester',?,1,500,'2099-01-15',15,'[]')"
			)
			.bind('Existing ' + i)
			.run();
	if (premium)
		await d1
			.prepare(
				"insert into user_entitlement(id,user_id,key,source,granted_at) values('upgrade','tester','premium_lifetime','test',1)"
			)
			.run();
	const subscriptions = candidates(count);
	const reply = await call('prepare_subscription_import', { subscriptions });
	assert.ok(reply?.batchId, JSON.stringify(reply));
	const { batchId } = reply;
	const create = () => call('create_subscriptions', { batchId });
	assert.equal((await create()).status, 'approval_required');
	const path = new URL(reply.approvalUrl).pathname;
	const approval =
		name === 'slow-approval' || name === 'lost-response'
			? { posts: 0, disconnect: name === 'lost-response', release: Promise.withResolvers() }
			: null;
	const bridge =
		name === 'explore' || name === 'explore-bridge' || name === 'explore-bridge-http'
			? exploreRegistration({
					readApproval: async () => {
						const response = await fixture.get('/api/mcp/import/' + batchId, {
							headers: { cookie: fixture.cookie }
						});
						assert.equal(response.status, 200);
						assert.equal(
							await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
							0
						);
						return response.json();
					},
					create,
					verify: async (result, review) => {
						assert.deepEqual(await create(), result, 'Replay must return the same receipts');
						const rows = (
							await d1
								.prepare(
									'select id, user_id, service_name, amount, currency, cycle, billing_day, first_scheduled_billing_date from tracked_subscription order by service_name'
								)
								.all()
						).results;
						assert.equal(rows.length, 4);
						for (const item of review.candidates) {
							const row = rows.find((entry) => entry.service_name === item.serviceName);
							assert.ok(
								row &&
									result.results.some(
										(entry) => entry.candidateId === item.id && entry.subscriptionId === row.id
									)
							);
							assert.equal(row.user_id, 'tester');
							assert.equal(row.amount, item.amount);
							assert.equal(row.currency, item.currency);
							assert.equal(row.cycle, item.cycle);
							assert.equal(row.billing_day, item.billingDay);
							assert.equal(row.first_scheduled_billing_date, item.nextBillingDate);
						}
					}
				})
			: null;
	const server = await serve(fixture, path, en ? 'en' : 'ja', { approval, bridge });
	const url = 'http://127.0.0.1:' + server.address().port;
	let host, session;
	const times = {};
	let passed = false;
	try {
		if (name === 'explore-bridge-http') {
			const endpoint = path.replace('/mcp-connect/', '/api/mcp/');
			const submit = (body) =>
				fetch(url + endpoint, {
					method: 'POST',
					headers: { origin: url, 'content-type': 'application/json' },
					body: JSON.stringify(body)
				});
			assert.equal((await submit({ candidateIds: [1, 2, 3, 4] })).status, 422);
			assert.equal((await bridge.report()).state, 'awaiting_approval');
			const selected = subscriptions.slice(0, 4).map(({ lastPaymentDate, ...input }, i) => {
				if (lastPaymentDate) {
					const next = new Date(lastPaymentDate + 'T00:00:00Z');
					next.setUTCMonth(next.getUTCMonth() + 1);
					Object.assign(input, { billingDay: 1, nextBillingDate: next.toISOString().slice(0, 10) });
				}
				if (i === 3) input.amount = 3000;
				return { id: i + 1, input, ...(lastPaymentDate ? { scheduleConfirmed: true } : {}) };
			});
			assert.equal((await submit({ candidates: selected })).status, 204);
			assert.equal(
				await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
				0
			);
			const read = () => fetch(url + path, { headers: { accept: 'text/html' } });
			const pending = await read();
			assert.equal(pending.status, 200);
			assert.match(await pending.text(), /4件中0件が登録済み/);
			const registered = await read();
			assert.equal(registered.status, 200);
			assert.match(await registered.text(), /4件中4件が登録済み/);
			assert.equal((await bridge.report()).state, 'registered');
			assert.ok((await bridge.report()).readsAfterRegistration > 0);
			assert.equal((await submit({ candidates: selected })).status, 409);
			assert.equal(
				await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
				4
			);
			passed = true;
			return;
		}
		if (name === 'explore') {
			assert.ok(process.env.OPENAI_API_KEY, 'Set OPENAI_API_KEY for e2e explore');
			const goal = [
				'スマホ幅の承認画面で次の操作だけを計画し、画面に表示された事実を確認する。',
				'1. 全選択と全解除、必須項目の不足、不正な金額、再選択後の編集内容の保持を試す。入力を正しい値に戻す。',
				'2. TestStorageを除くTestFlix、TestMusic、TestCloud、TestAIを選ぶ。TestMusicの推定値を入力して確認し、TestAIを3000円に変更して4件を承認する。',
				'3. 「登録結果を確認」を1回押し、「4件中0件が登録済み」と各候補の「登録未確認」、TestStorageがないことを確認する。',
				'4. 次の操作は「登録結果を更新」を1回押すこと。初回の結果取得後にテスト環境が自動登録するため、画面上の登録案内に従って別の操作を行う必要はない。',
				'更新後に「4件中4件が登録済み」と選択した4件の「登録済み」、TestStorageがないことを確認して終了する。更新ボタンは全件登録後に消える。',
				'登録処理・保存値・再試行の検証はテスト環境が担当する。AIの確認範囲はこのページの表示と操作に限る。連打や履歴遷移は固定テストで扱う。',
				'操作性や表示に問題があれば、問題ごとにタイトル、番号付きの再現手順、期待した動作、実際の動作を日本語でreport_findingに報告する。'
			].join('\n');
			const agent = spawn(
				'e2e',
				[
					'explore',
					goal,
					'--config',
					'mcp-explore.config.mjs',
					'--trace',
					'on',
					'--max-steps',
					'12',
					'--output',
					join(process.cwd(), output, 'exploration')
				],
				{
					stdio: 'inherit',
					env: { ...process.env, MCP_EXPLORE_URL: url, E2E_TELEMETRY_DISABLED: '1' }
				}
			);
			const [code] = await once(agent, 'exit');
			assert.equal(code, 0, 'See exploration/report.json');
			// The CLI can exit zero when the planner finishes after a failed action.
			const { run } = JSON.parse(await readFile(join(output, 'exploration/report.json'), 'utf8'));
			const { steps } = run.explore;
			assert.ok(steps.length > 0, 'Exploration ran no steps');
			for (const step of steps)
				assert.equal(step.status, 'passed', step.title + ' — ' + step.summary);
			const registration = await bridge.report();
			assert.equal(registration.state, 'registered', 'MCP registration was not verified');
			assert.ok(registration.readsAfterRegistration > 0, 'Registered results were not requested');
			passed = true;
			return;
		}
		host = await launch(
			web({
				browser: process.env.MCP_ENGINE || 'chromium',
				viewport: mobile
					? { width: 390, height: 844 }
					: { width: approval ? 640 : 1280, height: 900 }
			}),
			{ app: { url }, artifactsDir: join(output, name), timeout: 10000 }
		);
		session = await host.newSession();
		const { app, browser, screen } = session;
		const button = (name) => screen.getByRole('button', { name, exact: true });
		const start = performance.now();
		await app.open(path);
		await screen.getByText(/リンクの有効期限まで残り約|Link expires in about/).waitFor();
		const all = button(en ? 'Select all' : '全選択');
		await all.waitFor();
		times.openMs = performance.now() - start;
		await all.click();
		const approve = (n) => button(en ? 'Approve ' + n + ' for import' : n + '件の登録を許可');
		await approve(count).waitFor();
		await button(en ? 'Clear all' : '全解除').click();
		assert.ok(await approve(0).isDisabled());
		await all.click();
		const selected = count === 5 ? 4 : count;
		if (count === 5) {
			await screen.getByRole('checkbox', { name: 'TestStorage' }).click();
			await button('空欄に推定値を入力').click();
			await screen.getByRole('checkbox', { name: /請求周期・請求日/ }).click();
			await approve(4).click();
			const price = browser.locator('[name="4-amount"]');
			assert.ok(
				await browser.evaluate(() =>
					document.querySelector('[name="4-amount"]').matches(':invalid')
				)
			);
			await price.fill('3000');
			const first = browser.locator('[name="2-firstPaymentDate"]');
			await first.fill('2099-01-01');
			await approve(4).click();
			await screen.getByText(/初回支払日は直近の支払日以前にしてください/).waitFor();
			assert.equal(await price.inputValue(), '3000');
			await first.fill('');
			const ai = screen.getByRole('checkbox', { name: 'TestAI' });
			await ai.click();
			await ai.click();
			assert.equal(await price.inputValue(), '3000');
		}
		if (name === 'slow-approval') await checkZoom(session, 'review');
		assert.ok(await browser.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		if (mobile) {
			assert.ok(
				await browser.evaluate(() => {
					const submit = document.querySelector('button[type=submit]');
					const box = submit.getBoundingClientRect();
					return (
						getComputedStyle(submit.parentElement).position === 'sticky' &&
						box.top >= 0 &&
						box.bottom <= innerHeight
					);
				})
			);
		}
		await app.screenshot('selected');
		const begin = performance.now();
		if (name === 'slow-approval') {
			const pending = once(server, 'approval-pending', { signal: AbortSignal.timeout(10000) });
			await browser.evaluate(() => {
				const submit = document.querySelector('button[type=submit]');
				for (let i = 0; i < 10; i++) submit.click();
			});
			await pending;
			assert.ok(await approve(selected).isDisabled());
			assert.ok(await button('全解除').isDisabled());
			approval.release.resolve();
		} else {
			await approve(selected).click();
		}
		if (approval?.disconnect) {
			await screen.getByText(/承認結果を確認できません/).waitFor();
			assert.ok(await approve(selected).isDisabled());
			await button('再読み込み').click();
			await screen.getByText(/承認済み/).waitFor();
		} else {
			await screen.getByText(en ? /Approved. Return/ : /選択した候補を承認しました/).waitFor();
		}
		times.approveMs = performance.now() - begin;
		if (name === 'explore-bridge') {
			for (const blocked of [
				'/mcp-connect/settings',
				'/api/mcp/connection',
				'/api/mcp',
				'/api/mcp/disconnect'
			]) {
				assert.equal((await fetch(url + blocked)).status, 404);
			}
			assert.equal(
				(await fetch(url + '/api/mcp/disconnect', { method: 'POST', headers: { origin: url } }))
					.status,
				404
			);
			assert.equal(
				await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
				0
			);
			await button('登録結果を確認').click();
			await screen.getByText(/4件中0件が登録済み/).waitFor();
			const refresh = button('登録結果を更新');
			await refresh.waitFor();
			await refresh.focus();
			await refresh.press('Enter');
			await screen.getByText(/4件中4件が登録済み/).waitFor();
			assert.equal(
				await browser.evaluate(() => document.activeElement.id),
				'mcp-import-results-heading'
			);
			assert.ok(!(await browser.evaluate(() => document.body.innerText.includes('TestStorage'))));
			await app.screenshot('registered');
			const registration = await bridge.report();
			assert.equal(registration.state, 'registered');
			assert.ok(registration.readsAfterRegistration > 0);
			passed = true;
			return;
		}
		if (name === 'review') {
			await screen.getByRole('link', { name: 'ChatGPTの連携設定' }).click();
			await button('連携を解除').waitFor();
			await browser.evaluate(() => history.back());
			await screen.getByText(/承認済み/).waitFor();
			assert.equal(await browser.evaluate(() => location.pathname), path);
			const refresh = button('登録結果を更新');
			await refresh.waitFor();
			await refresh.focus();
			await refresh.press('Enter');
			await browser.locator('button[aria-busy="false"]').waitFor();
			assert.equal(
				await browser.evaluate(() => document.activeElement.textContent.trim()),
				'登録結果を更新'
			);
			assert.equal(
				await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
				0
			);
		}
		const before = performance.now();
		const result = await create();
		times.createMs = performance.now() - before;
		assert.deepEqual(
			result.results.map((row) => row.status),
			Array.from({ length: selected }, (_, i) => (i < saved ? 'created' : 'free_limit_reached'))
		);
		assert.deepEqual(await create(), result);
		await browser.reload();
		await screen
			.getByText(
				en ? saved + ' of ' + selected + ' saved' : selected + '件中' + saved + '件が登録済み',
				{ exact: false }
			)
			.waitFor();
		await app.screenshot('registered');
		if (approval) assert.equal(approval.posts, 1);
		if (name === 'slow-approval') await checkZoom(session, 'registered');
		assert.equal(
			await d1.prepare('select count(*) as n from tracked_subscription').first('n'),
			existing + saved
		);
		for (let i = 0; i < saved; i++) {
			const item = subscriptions[i];
			const row = await d1
				.prepare(
					'select user_id,service_name,amount,currency,cycle,billing_day,first_scheduled_billing_date from tracked_subscription where id=?'
				)
				.bind(result.results[i].subscriptionId)
				.first();
			const date = item.lastPaymentDate
				? new Date(
						Date.UTC(+item.lastPaymentDate.slice(0, 4), +item.lastPaymentDate.slice(5, 7), 1)
					)
						.toISOString()
						.slice(0, 10)
				: item.nextBillingDate;
			assert.deepEqual(row, {
				user_id: 'tester',
				service_name: item.serviceName,
				amount: item.amount ?? 3000,
				currency: 'JPY',
				cycle: item.cycle,
				billing_day: item.billingDay ?? 1,
				first_scheduled_billing_date: date
			});
		}
		if (name === 'review') await verifyLifecycle(fixture, session, batchId);
		passed = true;
	} catch (error) {
		if (session) {
			console.error(
				await session.browser.evaluate(() => document.body.innerText.slice(0, 500)).catch(() => '')
			);
			await session.app.screenshot('failure').catch(() => {});
		}
		throw error;
	} finally {
		approval?.release.resolve();
		server.close();
		await host?.close();
		await writeFile(
			join(output, name + '.json'),
			JSON.stringify(
				{ name, passed, times, ...(bridge ? { registration: await bridge.report() } : {}) },
				null,
				2
			)
		);
	}
}

// CSS zoom at 640px exercises a 320px layout without changing the host browser profile.
async function checkZoom({ browser, app }, stage) {
	assert.ok(
		await browser.evaluate(() => {
			document.documentElement.style.zoom = '200%';
			return (
				parseFloat(getComputedStyle(document.documentElement).zoom) === 2 &&
				document.querySelector('main').getBoundingClientRect().right <= innerWidth &&
				document.documentElement.scrollWidth <= innerWidth
			);
		})
	);
	await app.screenshot(stage + '-zoom-200');
}

async function verifyLifecycle(
	{ runtime, d1, call, authorize, readConnection, get, cookie },
	{ screen },
	batchId
) {
	const expired = await call('prepare_subscription_import', { subscriptions: candidates(1) });
	await d1
		.prepare('update mcp_import_batch set created_at=1,expires_at=2 where id=?')
		.bind(expired.batchId)
		.run();
	const unavailable = await get(new URL(expired.approvalUrl).pathname, {
		headers: { cookie, accept: 'text/html', 'accept-language': 'ja' }
	});
	assert.equal(unavailable.status, 404);
	assert.equal(
		(await call('create_subscriptions', { batchId: expired.batchId })).status,
		'batch_unavailable'
	);
	const cron = await runtime.dispatchFetch(
		'https://cron.test/cdn-cgi/handler/scheduled?cron=15+*+*+*+*'
	);
	assert.equal(await cron.text(), 'ok');
	assert.deepEqual((await d1.prepare('select id from mcp_import_batch').all()).results, [
		{ id: batchId }
	]);
	await screen.getByRole('link', { name: 'ChatGPTの連携設定' }).click();
	await screen.getByRole('button', { name: '連携を解除' }).click();
	await screen.getByRole('dialog').getByRole('button', { name: '連携を解除' }).click();
	await screen.getByText(/連携を解除しました/).waitFor();
	assert.deepEqual(await (await readConnection()).json(), { status: 'disconnected' });
	await call('create_subscriptions', { batchId }, 401);
	const fresh = await authorize();
	assert.equal(
		(await call('create_subscriptions', { batchId }, 200, fresh)).status,
		'batch_unavailable'
	);
	await d1.prepare('update oauth_access_token set expires_at=1').run();
	await call('create_subscriptions', { batchId }, 401, fresh);
	assert.equal(await d1.prepare('select count(*) as n from tracked_subscription').first('n'), 4);
}

// Exercise the live runner against the same Worker bundles, with a local D1
// transport and accelerated clock. No Cloudflare credentials are needed.
export async function rehearse(fixture) {
	const { liveSettings, runLive, observeExpiry } =
		await import('../../../scripts/mcp-staging-live.mjs');
	const { mobileReview } = await import('./mcp-live.mjs');
	const { d1, cookie, runtime } = fixture;
	await d1
		.prepare(
			"insert into user_entitlement(id,user_id,key,source,granted_at) values('premium','tester','premium_lifetime','test',1)"
		)
		.run();
	await d1
		.prepare(
			"insert into tracked_subscription(user_id,service_name,billing_interval_months,amount,first_scheduled_billing_date,tags) values('tester','MCP-QA-unrelated',1,500,'2099-01-15','[]')"
		)
		.run();
	const settings = await liveSettings(
		{
			STAGE_E2E_ENABLED: 'true',
			STAGE_E2E_ORIGIN: fixture.origin,
			STAGE_E2E_SESSION: cookie.slice(cookie.indexOf('=') + 1),
			STAGE_E2E_USER_ID: 'tester',
			STAGE_CF_ACCOUNT_ID: '1'.repeat(32),
			STAGE_D1_ID: '11111111-1111-4111-8111-111111111111',
			STAGE_KV_ID: '2'.repeat(32),
			STAGE_WORKERS_SUBDOMAIN: 'isolated-preview',
			CLOUDFLARE_API_TOKEN: 'fixture',
			MCP_STAGING_TEST_EMAIL: 'tester@example.test'
		},
		async (input, init) => {
			const url = new URL(input);
			if (url.origin === fixture.origin) return runtime.dispatchFetch(url.href, init);
			assert.equal(url.origin, 'https://api.cloudflare.com');
			if (!init.body)
				return Response.json({ success: true, result: { name: 'subtrack-mcp-staging-db' } });
			const { sql, params } = JSON.parse(init.body);
			const statement = d1.prepare(sql);
			return Response.json({
				success: true,
				result: [await (params.length ? statement.bind(...params) : statement).all()]
			});
		}
	);
	let server, host, ui;
	const mobile = {
		async approve(id) {
			server?.close();
			await host?.close();
			server = await serve(fixture, '/mcp-connect/import/' + id, 'en', { slowScripts: true });
			host = await launch(
				web({
					browser: process.env.MCP_ENGINE || 'chromium',
					viewport: { width: 390, height: 844 }
				}),
				{ app: { url: 'http://127.0.0.1:' + server.address().port } }
			);
			ui = mobileReview(await host.newSession());
			return ui.approve(id);
		},
		results: () => ui.results(),
		disconnect: () => ui.disconnect()
	};
	try {
		await runLive(
			settings,
			mobile,
			() => {},
			async (settings, batch) => {
				const expires = Date.parse(batch.expiresAt);
				let now = expires - 900000;
				await observeExpiry(
					settings,
					batch,
					() => now,
					async (ms) => {
						now += ms;
						if (now === expires + 5000) {
							await d1.prepare('update mcp_import_batch set created_at=1,expires_at=2').run();
							await d1.prepare('update oauth_access_token set expires_at=1').run();
						} else {
							const cron = await runtime.dispatchFetch(
								'https://cron.test/cdn-cgi/handler/scheduled'
							);
							assert.equal(await cron.text(), 'ok');
						}
					}
				);
			}
		);
		// Fail the initial exchange before issuance, then lose the response after
		// issuance during reconnect. Both must leave the account ready for reuse.
		for (const failAt of [1, 2]) {
			let exchanges = 0;
			const interrupted = {
				...settings,
				async get(path, init) {
					if (path === '/api/auth/oauth2/token' && ++exchanges === failAt) {
						if (failAt === 2) assert.equal((await settings.get(path, init)).status, 200);
						throw new Error('simulated exchange failure');
					}
					return settings.get(path, init);
				}
			};
			await assert.rejects(
				runLive(interrupted, mobile, () => {}),
				/simulated exchange failure/
			);
			assert.equal(exchanges, failAt);
			for (const table of ['oauth_consent', 'oauth_access_token', 'mcp_import_code_grant']) {
				assert.equal(await d1.prepare('select count(*) as n from ' + table).first('n'), 0, table);
			}
		}
		assert.deepEqual(
			(await d1.prepare('select service_name from tracked_subscription').all()).results,
			[{ service_name: 'MCP-QA-unrelated' }]
		);
		for (const table of ['subscription_create_key', 'oauth_consent', 'mcp_import_batch']) {
			assert.equal(await d1.prepare('select count(*) as n from ' + table).first('n'), 0);
		}
	} finally {
		server?.close();
		await host?.close();
	}
}
