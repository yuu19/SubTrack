import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = fileURLToPath(new URL('../../', import.meta.url));
const databaseDir = mkdtempSync(join(tmpdir(), 'subtrack-e2e-com-'));
const env = {
	...process.env,
	E2E_DB_PATH: join(databaseDir, 'subtrack.sqlite'),
	E2E_AUTH_DISABLE_STRIPE: 'true',
	BETTER_AUTH_URL: 'http://127.0.0.1:4183',
	BETTER_AUTH_SECRET: 'local-subtrack-e2e-com-test-secret',
	SUBTRACK_API_PORT: '6183',
	OPENAI_API_KEY: 'e2e-com-placeholder',
	AI_IMAGE_ENABLED: 'true',
	AI_IMAGE_DAILY_LIMIT: '10',
	AI_IMAGE_MONTHLY_LIMIT: '20'
};

try {
	execFileSync('pnpm', ['--dir', '../api', 'exec', 'drizzle-kit', 'push', '--force'], {
		cwd: webDir,
		env,
		stdio: 'inherit'
	});
	const app = spawn(
		process.execPath,
		['scripts/run-dev.mjs', '--host', '127.0.0.1', '--port', '4183', '--strictPort'],
		{ cwd: webDir, env, stdio: 'inherit' }
	);
	for (const signal of ['SIGINT', 'SIGTERM']) {
		process.once(signal, () => app.kill(signal));
	}
	const code = await new Promise((resolve, reject) => {
		app.once('error', reject);
		app.once('exit', (status, signal) => resolve(status ?? (signal ? 0 : 1)));
	});
	process.exitCode = code;
} finally {
	rmSync(databaseDir, { recursive: true, force: true });
}
