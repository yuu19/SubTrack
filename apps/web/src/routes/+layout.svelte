<script lang="ts">
	import { Toaster } from 'svelte-sonner';
	import { onMount } from 'svelte';
	import { capturePwaInstall } from '$lib/components/push/pwa-install';
	import '../app.css';
	import '../nprogress.css';
	import NProgress from 'nprogress';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { getLocalePrefix } from '@subtrack/domain/locale-routing';
	import { baseLocale, getLocale, isLocale, setLocale } from '$lib/paraglide/runtime';

	import { afterNavigate, beforeNavigate } from '$app/navigation';

	let { children } = $props();
	onMount(capturePwaInstall);
	const localeRenderKey = $derived(getLocalePrefix(page.url.pathname) ?? baseLocale);

	$effect(() => {
		document.documentElement.lang = localeRenderKey;
	});

	if (browser) {
		const docLang = document.documentElement.lang;
		const locale = isLocale(docLang) ? docLang : baseLocale;

		try {
			if (getLocale() !== locale) {
				void setLocale(locale, { reload: false });
			}
		} catch {
			void setLocale(locale, { reload: false });
		}
	}

	if (browser) {
		NProgress.configure({
			showSpinner: false
		});

		beforeNavigate((navigation) => {
			if (navigation.willUnload) return;
			NProgress.start();
		});

		afterNavigate(() => {
			NProgress.done();
		});
	}
</script>

<svelte:head>
	<link rel="manifest" href="/manifest.webmanifest" />
	<link rel="apple-touch-icon" href="/favicon.png" />
	<meta name="theme-color" content="#ffffff" />
</svelte:head>

<Toaster closeButton richColors />

{#key localeRenderKey}
	{@render children()}
{/key}
