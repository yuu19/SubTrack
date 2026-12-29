import { web } from '@e2e-dev/web';
import { codex } from '@e2e-dev/acp';
import type { E2EConfig } from 'e2e';

// Only the local SubTrack server is used. Never point this harness at production.
const origin = 'http://127.0.0.1:4173';

export default {
	targets: [
		{
			name: 'app',
			engine: web({ locale: 'ja-JP' }),
			app: { url: origin + '/ja/subscriptions' }
		},
		{
			name: 'demo',
			engine: web({ locale: 'ja-JP' }),
			app: { url: origin + '/ja/demo' }
		}
	],
	agents: { default: { executor: codex() } }
} satisfies E2EConfig;
