import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { DEFAULT_LOCALE } from '@subtrack/domain/constant';
import { getLocalePrefix, localizePathname } from '@subtrack/domain/locale-routing';

export const load: PageServerLoad = async ({ parent, url }) => {
	const { user } = await parent();
	if (user) {
		redirect(
			303,
			localizePathname('/subscriptions', getLocalePrefix(url.pathname) ?? DEFAULT_LOCALE)
		);
	}

	return {};
};
