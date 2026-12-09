import type { AppLocale } from '@subtrack/domain/constant';
import { userConfigSchema, type UserConfigType } from '@subtrack/schemas/user-config';
import { Context } from 'runed';
export {
	userConfigSchema,
	type UserConfigType,
	type ActiveTheme
} from '@subtrack/schemas/user-config';

/**
 * サーバ側をたたく処理が入っているので、この部分はService層を作ったほうがいいかも
 */
export class UserConfig {
	#config = $state<UserConfigType>(userConfigSchema.parse({}));

	constructor(config: UserConfigType) {
		this.#config = config;
	}

	replaceFromServer(config: UserConfigType): void {
		this.#config = config;
	}

	get current(): UserConfigType {
		return this.#config;
	}

	async #persistConfig(config: Partial<UserConfigType>, expectedUserId?: string): Promise<boolean> {
		if (typeof window === 'undefined') return true;

		try {
			const response = await fetch('/api/user-config', {
				method: 'POST',
				headers: {
					'content-type': 'application/json'
				},
				body: JSON.stringify({ ...config, expectedUserId })
			});

			return response.ok;
		} catch {
			return false;
		}
	}

	setConfig(config: Partial<UserConfigType>): void {
		this.#config = { ...this.#config, ...config };
		void this.#persistConfig(config);
	}

	async updateConfig(config: Partial<UserConfigType>, expectedUserId?: string): Promise<boolean> {
		const saved = await this.#persistConfig(config, expectedUserId);
		if (saved) {
			this.#config = {
				...this.#config,
				...config,
				...(config.notificationMethod && { notificationPreferenceReviewed: true })
			};
		}
		return saved;
	}

	setLocale(locale: AppLocale): void {
		this.#config = { ...this.#config, locale };
	}
}

export const UserConfigContext = new Context<UserConfig>('UserConfigContext');
