export type PushEnvironment = {
	kind: 'apple-install' | 'ready' | 'unsupported';
	standalone: boolean;
	isAppleMobile: boolean;
	platform: 'apple-mobile' | 'android' | 'desktop';
};

export type PushCapabilities = {
	userAgent: string;
	platform: string;
	maxTouchPoints: number;
	standalone: boolean;
	hasPushApis: boolean;
	secureContext: boolean;
};

/**
 * Do not reject browsers based on an incomplete or desktop-mode UA. Platform
 * hints are only used to pick instructions; actual Push support is feature-tested.
 */
export function classifyPushEnvironment({
	userAgent,
	platform,
	maxTouchPoints,
	standalone,
	hasPushApis,
	secureContext
}: PushCapabilities): PushEnvironment {
	const isAppleMobile =
		/iPhone|iPad|iPod/i.test(userAgent) ||
		((/^Mac/i.test(platform) || /Macintosh/i.test(userAgent)) && maxTouchPoints > 1);
	const environmentPlatform = isAppleMobile
		? 'apple-mobile'
		: /Android/i.test(userAgent)
			? 'android'
			: 'desktop';

	let kind: PushEnvironment['kind'] = 'unsupported';
	if (secureContext && isAppleMobile && !standalone) {
		const os = userAgent.match(/(?:CPU(?: iPhone)? OS|iPhone OS) (\d+)(?:[_.](\d+))?/i);
		// Desktop-mode Safari often omits iPadOS. In that case offer the guide
		// with a version caveat rather than asserting the OS is supported.
		if (!os || Number(os[1]) > 16 || (Number(os[1]) === 16 && Number(os[2] ?? 0) >= 4)) {
			kind = 'apple-install';
		}
	} else if (secureContext && hasPushApis) {
		kind = 'ready';
	}

	return { kind, standalone, isAppleMobile, platform: environmentPlatform };
}

export function getPushEnvironment(): PushEnvironment {
	return classifyPushEnvironment({
		userAgent: navigator.userAgent,
		platform: navigator.platform,
		maxTouchPoints: navigator.maxTouchPoints,
		standalone:
			(typeof window.matchMedia === 'function' &&
				window.matchMedia('(display-mode: standalone)').matches) ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true,
		hasPushApis:
			'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
		secureContext: window.isSecureContext
	});
}
