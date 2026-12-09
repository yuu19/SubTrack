import type { AppLocale } from '@subtrack/domain/constant';
import { localizeInternalHref } from '@subtrack/domain/locale-routing';

export const landingHref = (path: string, locale: AppLocale, base: string, url: URL) => {
	// SvelteKit can make the SSR base relative ("." at /ja or /en).
	// Resolve it against the page before appending an explicitly localized path.
	const root =
		base && !base.startsWith('/') ? new URL(`${base}/`, url).pathname.slice(0, -1) : base;
	return `${root}${localizeInternalHref(path, locale)}`;
};
