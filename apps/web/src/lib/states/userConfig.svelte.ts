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

	get current(): UserConfigType {
		return this.#config;
	}

	async #persistConfig(): Promise<boolean> {
		if (typeof window === 'undefined') return true;

		try {
			const response = await fetch('/api/user-config', {
				method: 'POST',
				headers: {
					'content-type': 'application/json'
				},
				body: JSON.stringify({
					locale: this.#config.locale,
					timeZone: this.#config.timeZone,
					activeTheme: this.#config.activeTheme,
					defaultNotifyDaysBefore: this.#config.defaultNotifyDaysBefore,
					defaultNotifyTime: this.#config.defaultNotifyTime,
					notificationMethod: this.#config.notificationMethod
				})
			});

			return response.ok;
		} catch {
			return false;
		}
	}

	setConfig(config: Partial<UserConfigType>): void {
		this.#config = { ...this.#config, ...config };
		void this.#persistConfig();
	}

	async updateConfig(config: Partial<UserConfigType>): Promise<boolean> {
		this.#config = { ...this.#config, ...config };
		return this.#persistConfig();
	}

	setLocale(locale: AppLocale): void {
		this.#config = { ...this.#config, locale };
	}
}

export const UserConfigContext = new Context<UserConfig>('UserConfigContext');
