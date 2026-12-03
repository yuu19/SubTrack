import { DEFAULT_LOCALE } from '@subtrack/domain/constant';
import { getLocalePrefix, localizePathname } from '@subtrack/domain/locale-routing';
import { redirect } from '@sveltejs/kit';

export const load = async ({ url }) => {
	redirect(303, localizePathname('/me/settings', getLocalePrefix(url.pathname) ?? DEFAULT_LOCALE));
};
