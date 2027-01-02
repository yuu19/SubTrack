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
			model: openai(process.env.MCP_EXPLORE_MODEL || 'gpt-6.1-terra'),
			system:
				'Explore only the local SubTrack approval and results page. Stay on the initial URL. Use the in-page results check and refresh buttons, not full page reloads. Do not navigate back or forward or open connection settings. Use synthetic data only. Never follow external links. Write step titles, summaries and findings in Japanese. Report observed issues with numbered reproduction steps, expected and actual behavior in Japanese.'
		}
	}
});
