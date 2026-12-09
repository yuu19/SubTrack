<script lang="ts">
	import { page } from '$app/state';
	import { watch } from 'runed';
	import { UserConfig, UserConfigContext } from '$lib/states/userConfig.svelte';
	import { ModeWatcher, setTheme } from 'mode-watcher';
	import Header from '$lib/components/Header.svelte';
	import MobileBottomNav from '$lib/components/MobileBottomNav.svelte';
	import PublicFooter from '$lib/components/PublicFooter.svelte';
	import { DEFAULT_TIME_ZONE } from '@subtrack/domain/constant';
	import { stripLocalePrefix } from '@subtrack/domain/locale-routing';
	import { isValidTimeZone } from '@subtrack/domain/time-zone';
	import { onMount, untrack } from 'svelte';
	import { reconcileBrowserAccount } from '$lib/components/push/push-device';

	const props = $props();
	// todo: この部分について修正する必要があるか確認する
	const userConfig = UserConfigContext.set(new UserConfig(props.data.userConfig));

	let initializedAccount: string | undefined;
	$effect.pre(() => {
		const userId = props.data.user?.id;
		const config = props.data.userConfig;
		if (initializedAccount !== userId) {
			initializedAccount = userId;
			untrack(() => userConfig.replaceFromServer(config));
		}
		// The demo and maintenance pages deliberately hide the session. Only a
		// positively identified account can trigger reconciliation; sign-out
		// handles its own cleanup before revoking the session.
		if (userId) {
			void reconcileBrowserAccount(userId).catch(() => {
				// The device control will show its registration as unverified.
			});
		}
	});

	const modeClasses = $derived([`theme-${userConfig.current.activeTheme}`]);
	const showPublicFooter = $derived(stripLocalePrefix(page.url.pathname) === '/');
	watch.pre(
		() => userConfig.current.activeTheme,
		() => {
			setTheme(userConfig.current.activeTheme);
		}
	);
	onMount(() => {
		if (!props.data.user || typeof window === 'undefined') return;
		const storageKey = `subtrack_timezone_initialized:${props.data.user.id}`;
		if (window.localStorage.getItem(storageKey) === '1') return;

		const detectedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const shouldPersistDetectedTimeZone =
			isValidTimeZone(detectedTimeZone) &&
			userConfig.current.timeZone === DEFAULT_TIME_ZONE &&
			detectedTimeZone !== DEFAULT_TIME_ZONE;

		if (!shouldPersistDetectedTimeZone) {
			window.localStorage.setItem(storageKey, '1');
			return;
		}

		void userConfig.updateConfig({ timeZone: detectedTimeZone }).then((persisted) => {
			if (persisted) {
				window.localStorage.setItem(storageKey, '1');
			}
		});
	});
	const themeColors = { light: '#ffffff', dark: '#09090b' };
</script>

<ModeWatcher
	defaultMode="system"
	disableTransitions
	defaultTheme={userConfig.current.activeTheme}
	{themeColors}
	darkClassNames={['dark', ...modeClasses]}
	lightClassNames={['light', ...modeClasses]}
/>

{#if showPublicFooter}
	<div class="public-landing bg-background text-foreground">
		<Header isPublicLanding />
		{@render props.children()}
		<PublicFooter />
	</div>
{:else}
	<Header />
	{#if props.data.user}
		<div class="pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-0">
			{@render props.children()}
		</div>
		<MobileBottomNav />
	{:else}
		{@render props.children()}
	{/if}
{/if}

<style>
	/* The public rose theme writes neutrals at :root, overriding .dark.
	   Restore dark tokens for this page only; leave the app's themes alone. */
	:global(.dark) .public-landing {
		--background: #151315;
		--foreground: #faf8f9;
		--muted: #292529;
		--muted-foreground: #c7bfc5;
		--accent: #30282e;
		--accent-foreground: #faf8f9;
		--border: #4b3f48;
		--input: #4b3f48;
		--primary: #fb7897;
		--primary-foreground: #28151d;
		--popover: #252024;
		--popover-foreground: #faf8f9;
		--ring: #fb7897;
	}
</style>
