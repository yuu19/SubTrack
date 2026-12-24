import { gateway } from 'ai';
import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

const url = 'http://127.0.0.1:4183';
const agentModel = process.env.SUBTRACK_E2E_AGENT_MODEL;

export default {
	...(agentModel ? { agents: { default: { model: gateway(agentModel) } } } : {}),
	targets: [
		{
			name: 'mobile-web',
			engine: web({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' }),
			app: {
				url,
				readyUrl: `${url}/favicon.png`,
				command: { executable: process.execPath, args: ['start-test-app.mjs'] }
			}
		}
	],
	workers: 1,
	timeout: 120_000,
	output: '.tmp/e2e-com'
} satisfies E2EConfig;
