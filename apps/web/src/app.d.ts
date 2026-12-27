import type { TSubscription, TUser } from '$lib/types';
declare global {
	namespace App {
		interface Platform {
			env: { API: Fetcher };
			cf: CfProperties;
			ctx: ExecutionContext;
		}
		interface Locals { apiCookies: string[]; maintenanceAnonymousPage?: boolean }
		interface Error { maintenance?: { locale: 'ja' | 'en'; resumeAt?: string } }
		interface PageData {
			user?: Pick<TUser, 'id' | 'name' | 'email' | 'role' | 'createdAt'> | null;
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
