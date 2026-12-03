import type { TSubscription, TUser } from '$lib/types';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

// for information about these interfaces
type Schema = typeof import('./lib/server/db/schema');
declare global {
	namespace App {
		interface Error {
			maintenance?: { locale: import('$lib/constant').AppLocale; resumeAt?: string };
		}
		interface Platform {
			env: {
				DB: D1Database;
				OPENAI_API_KEY?: string;
				AI_IMAGE_ENABLED?: string;
				AI_IMAGE_DAILY_LIMIT?: string;
				AI_IMAGE_MONTHLY_LIMIT?: string;
				BUCKET: R2Bucket;
				kv: KVNamespace;
			};
			cf: CfProperties;
			ctx: ExecutionContext;
		}

		interface Locals {
			maintenanceAnonymousPage?: boolean;
			db: DrizzleD1Database<Schema> | BetterSQLite3Database<Schema>;
			bucket: R2Bucket;
		}
		interface PageData {
			user: TUser;
			subscription?: TSubscription | null;
		}
		namespace Superforms {
			type Message = {
				type: 'error' | 'success';
				text: string;
			};
		}
	}
}

export {};
