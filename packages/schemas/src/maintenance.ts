import { z } from 'zod';

export const MAINTENANCE_KEY = 'maintenance';
export const MAINTENANCE_RESPONSE_HEADER = 'x-subtrack-maintenance';
export const maintenanceConfigSchema = z.strictObject({
	mode: z.enum(['off', 'app', 'all']),
	pauseBackground: z.boolean().default(false),
	resumeAt: z.iso.datetime({ offset: true }).optional()
});
export type MaintenanceConfig = z.infer<typeof maintenanceConfigSchema>;

export const maintenanceOff: MaintenanceConfig = { mode: 'off', pauseBackground: false };
export const maintenanceRestricted: MaintenanceConfig = { mode: 'all', pauseBackground: true };

type MaintenanceSettingsStore = { get(key: string, type: 'text'): Promise<string | null> };

export async function readMaintenance(
	kv: MaintenanceSettingsStore | undefined,
	allowMissing = false
): Promise<MaintenanceConfig> {
	if (!kv) return allowMissing ? maintenanceOff : maintenanceRestricted;
	try {
		const raw = await kv.get(MAINTENANCE_KEY, 'text');
		return raw === null ? maintenanceOff : maintenanceConfigSchema.parse(JSON.parse(raw));
	} catch {
		// An unavailable setting must not reopen write paths during a migration.
		return maintenanceRestricted;
	}
}

const backgroundEndpoints = new Set([
	'/api/auth/stripe/webhook',
	'/api/stripe/webhook',
	'/api/notifications/dispatch'
]);

export const isBackgroundEndpoint = (method: string, path: string) =>
	method === 'POST' && backgroundEndpoints.has(path);

export function maintenanceResponseDetails(config: MaintenanceConfig, locale: 'ja' | 'en') {
	const resumeMs = config.resumeAt ? Date.parse(config.resumeAt) - Date.now() : 0;
	const resumeAt = resumeMs > 0 ? config.resumeAt : undefined;
	const message = locale === 'ja' ? 'ただいまメンテナンス中です' : 'SubTrack is undergoing maintenance';
	const headers = {
		'Cache-Control': 'no-store',
		'Retry-After': String(resumeAt ? Math.ceil(resumeMs / 1000) : 300),
		'Content-Language': locale,
		[MAINTENANCE_RESPONSE_HEADER]: 'true'
	};
	return { resumeAt, message, headers };
}
