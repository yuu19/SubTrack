import { writable } from 'svelte/store';
import { getPushEnvironment, type PushEnvironment } from './pwa-environment';

type InstallPromptEvent = Event & {
	prompt: () => Promise<unknown>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type InstallState = {
	promptAvailable: boolean;
	busy: boolean;
	installedThisSession: boolean;
	snoozed: boolean;
	failed: boolean;
	environment: PushEnvironment | null;
};

const snoozeKey = 'subtrack:pwa-install-dismissed-until';
const oneWeek = 7 * 24 * 60 * 60 * 1000;
let deferredPrompt: InstallPromptEvent | null = null;
const store = writable<InstallState>({
	promptAvailable: false,
	busy: false,
	installedThisSession: false,
	snoozed: false,
	failed: false,
	environment: null
});

export const pwaInstallState = { subscribe: store.subscribe };

function isSnoozed() {
	try {
		const until = Number(window.localStorage.getItem(snoozeKey));
		return Number.isFinite(until) && until > Date.now();
	} catch {
		return false;
	}
}

export function snoozePwaInstall() {
	try {
		window.localStorage.setItem(snoozeKey, String(Date.now() + oneWeek));
	} catch {
		// A storage restriction still allows dismissing the current suggestion.
	}
	store.update((current) => ({ ...current, snoozed: true }));
}

export function capturePwaInstall() {
	const displayMode = window.matchMedia('(display-mode: standalone)');
	const refresh = () => {
		const environment = getPushEnvironment();
		store.update((current) => ({ ...current, environment }));
	};
	const capture = (event: Event) => {
		const candidate = event as Partial<InstallPromptEvent>;
		if (typeof candidate.prompt !== 'function' || !candidate.userChoice) return;
		event.preventDefault();
		deferredPrompt = event as InstallPromptEvent;
		store.update((current) => ({ ...current, promptAvailable: true, failed: false }));
	};
	const installed = () => {
		deferredPrompt = null;
		store.update((current) => ({
			...current,
			promptAvailable: false,
			installedThisSession: true,
			failed: false
		}));
	};
	window.addEventListener('beforeinstallprompt', capture);
	window.addEventListener('appinstalled', installed);
	window.addEventListener('pageshow', refresh);
	displayMode.addEventListener?.('change', refresh);
	store.update((current) => ({ ...current, snoozed: isSnoozed() }));
	refresh();

	return () => {
		window.removeEventListener('beforeinstallprompt', capture);
		window.removeEventListener('appinstalled', installed);
		window.removeEventListener('pageshow', refresh);
		displayMode.removeEventListener?.('change', refresh);
		deferredPrompt = null;
		store.set({
			promptAvailable: false,
			busy: false,
			installedThisSession: false,
			snoozed: false,
			failed: false,
			environment: null
		});
	};
}

export async function promptPwaInstall() {
	if (!deferredPrompt) return;
	const prompt = deferredPrompt;
	deferredPrompt = null;
	store.update((current) => ({ ...current, promptAvailable: false, busy: true, failed: false }));
	try {
		await prompt.prompt();
		const { outcome } = await prompt.userChoice;
		// Acceptance is not installation. Only appinstalled or standalone
		// qualifies as an observed install/installed launch.
		if (outcome === 'dismissed') snoozePwaInstall();
	} catch {
		store.update((current) => ({ ...current, failed: true }));
	} finally {
		store.update((current) => ({ ...current, busy: false }));
	}
}
