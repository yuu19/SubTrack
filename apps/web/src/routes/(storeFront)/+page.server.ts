import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { DEFAULT_LOCALE } from '@subtrack/domain/constant';
import { getLocalePrefix } from '@subtrack/domain/locale-routing';
import {
	notificationSubscriptionParam,
	parseSubscriptionLinkId,
	subscriptionDetailPath
} from '@subtrack/domain/subscription-deep-link';

export const load = (async ({ parent, url, setHeaders }) => {
	const { user } = await parent();
	const notificationSubscriptionId = parseSubscriptionLinkId(
		url.searchParams.get(notificationSubscriptionParam)
	);
	if (notificationSubscriptionId) setHeaders({ 'cache-control': 'private, no-store' });
	if (user) {
		redirect(
			303,
			subscriptionDetailPath(
				getLocalePrefix(url.pathname) ?? DEFAULT_LOCALE,
				notificationSubscriptionId
			)
		);
	}

	return { notificationSubscriptionId };
}) satisfies PageServerLoad;
