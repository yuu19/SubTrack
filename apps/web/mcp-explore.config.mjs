import { defineConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { openai } from '@ai-sdk/openai';

const url = process.env.MCP_EXPLORE_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url ?? ''))
	throw new Error('Expected isolated MCP fixture');
export default defineConfig({
	targets: [{ engine: web({ viewport: { width: 390, height: 844 } }), app: { url } }],
	agents: {
		default: {
			model: openai(process.env.MCP_EXPLORE_MODEL || 'gpt-5-mini'),
			system:
				'Explore only the local SubTrack approval page. Use synthetic data only. Never follow external links. Report observed issues with reproduction steps.'
		}
	}
});
