import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { launch } from '@e2e-dev/core';
import { web } from '@e2e-dev/web/engine';
import { liveSettings, runLive } from '../../../scripts/mcp-staging-live.mjs';

export function mobileReview({ app, browser, screen }, mark = () => {}) {
	const button = (name) => screen.getByRole('button', { name });
	return {
		async approve(id) {
			await app.open('/mcp-connect/import/' + id);
			// Select all is server-rendered. The expiry countdown only appears after
			// onMount, when the review's click handlers are attached.
			mark('waiting-for-review');
			await screen.getByText(/リンクの有効期限まで残り約|Link expires in about/).waitFor();
			mark('selecting-all');
			await button(/^(全選択|Select all)$/).click();
			const submit = button(/^(20件の登録を許可|Approve 20 for import)$/);
			await submit.waitFor();
			assert.ok(
				await browser.evaluate(() => {
					const rect = document.querySelector('button[type=submit]').getBoundingClientRect();
					return (
						document.documentElement.scrollWidth <= innerWidth &&
						rect.top >= 0 &&
						rect.bottom <= innerHeight
					);
				})
			);
			mark('submitting-approval');
			await submit.click();
			await screen.getByText(/選択した候補を承認しました|Approved. Return/).waitFor();
		},
		async results() {
			await browser.reload();
			await screen.getByText(/20件中20件が登録済み|20 of 20 saved/).waitFor();
		},
		async disconnect() {
			await app.open('/mcp-connect/settings');
			const name = /^(連携を解除|Disconnect)$/;
			await button(name).click();
			await screen.getByRole('dialog').getByRole('button', { name }).click();
			await screen.getByText(/連携を解除しました|ChatGPT was disconnected/).waitFor();
		}
	};
}

async function main() {
	const dir = 'test-results/mcp-live';
	await mkdir(dir, { recursive: true });
	// Only persist explicit milestones. The real page contains the tester's email.
	const mark = (step, value) => {
		const line = JSON.stringify({ step, value, at: new Date().toISOString() });
		console.log(line);
		appendFileSync(dir + '/report.jsonl', line + '\n');
	};
	let host, session;
	const env = { ...process.env };
	const open = async (origin, headed) => {
		host = await launch(web({ viewport: { width: 390, height: 844 } }), {
			app: { url: origin },
			timeout: 30000,
			headed
		});
		session = await host.newSession();
	};
	async function login(origin) {
		assert.ok(!env.CI && env.STAGE_E2E_INTERACTIVE === 'true', 'Interactive login disabled');
		await open(origin, true);
		await session.app.open('/mcp-connect/settings');
		mark('waiting-for-google-login');
		await session.screen.getByText(/未連携|Not connected/).waitFor({ timeout: 300000 });
		const cookies = await session.browser.cookies(origin);
		return cookies.find((c) => c.name === '__Secure-better-auth.session_token')?.value;
	}
	try {
		mark('started');

		delete process.env.CLOUDFLARE_API_TOKEN;
		delete process.env.STAGE_E2E_SESSION;
		delete process.env.MCP_STAGING_TEST_EMAIL;
		delete process.env.STAGE_E2E_USER_ID;
		const settings = await liveSettings(env, fetch, login);
		mark('preflight');
		if (!session) {
			await open(settings.origin, false);
			mark('browser-opened');
			await session.browser.setCookies([
				{
					name: '__Secure-better-auth.session_token',
					value: settings.sessionValue,
					url: settings.origin + '/',
					secure: true,
					httpOnly: true,
					sameSite: 'Lax'
				}
			]);
		}
		mark('browser-ready');
		await runLive(settings, mobileReview(session, mark), mark);
		mark('passed');
	} catch (error) {
		mark('failed');
		throw error;
	} finally {
		await host?.close();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch(() => {
		console.error('Staging validation failed. Check the last milestone and dedicated session.');
		process.exitCode = 1;
	});
}
