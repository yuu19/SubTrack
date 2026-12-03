import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const flags = process.argv.slice(2);
const i = flags.lastIndexOf('--port');
const webPort = i < 0 ? 5173 : Number(flags[i + 1]);
const apiPort = process.env.SUBTRACK_API_PORT ?? String(webPort + 2000);
const apiCwd = fileURLToPath(new URL('../../api/', import.meta.url));

for (const file of ['.env', '.dev.vars']) {
	if (existsSync(file)) process.loadEnvFile(file);
}
const env = {
	...process.env,
	SUBTRACK_LOCAL_API: 'true',
	SUBTRACK_API_PORT: apiPort,
	SUBTRACK_API_ORIGIN: `http://127.0.0.1:${apiPort}`,
	E2E_DB_PATH: resolve(process.env.E2E_DB_PATH ?? 'local.db'),
	BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? `http://127.0.0.1:${webPort}`,
	BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? 'local-only-subtrack-development-secret'
};
// Wrangler installs a proxy dispatcher in its Node process when proxy variables
// are set. The Web dev process only needs the loopback service connection.
const webEnv = { ...env };
for (const key of Object.keys(webEnv)) {
	if (/^(?:https?|all)_proxy$/i.test(key)) delete webEnv[key];
}
const children = [
	spawn('pnpm', ['run', 'dev'], { cwd: apiCwd, env, stdio: 'inherit' }),
	spawn('pnpm', ['exec', 'vite', 'dev', ...flags], { env: webEnv, stdio: 'inherit' })
];
let stopping = false;
const stop = (code = 0) => {
	if (stopping) return;
	stopping = true;
	process.exitCode = code;
	for (const p of children) p.kill();
};
for (const child of children) {
	child.on('error', (error) => {
		console.error(error);
		stop(1);
	});
	child.on('exit', (code) => stop(code ?? 0));
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
