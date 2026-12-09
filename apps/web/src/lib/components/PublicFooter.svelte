<script lang="ts">
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { landingHref } from '$lib/content/landing-links';
	import { resolveLocale } from '$lib/locale';
	import { getLocale } from '$lib/paraglide/runtime';
	import { m } from '$lib/paraglide/messages.js';

	const locale = $derived(resolveLocale(getLocale()));
	const localizedHref = (href: string) => landingHref(href, locale, base, page.url);
	const copy = $derived(
		locale === 'en'
			? {
					faq: 'FAQ',
					commerce: 'Commercial Transactions',
					caption: 'Legal information and support resources for SubTrack'
				}
			: {
					faq: 'よくある質問',
					commerce: '特定商取引法に基づく表記',
					caption: 'SubTrack の公開情報とサポート案内'
				}
	);

	const links = $derived([
		{ href: localizedHref('/faq'), label: copy.faq },
		{ href: localizedHref('/commercial-transactions'), label: copy.commerce },
		{ href: localizedHref('/terms'), label: m.legal_terms() },
		{ href: localizedHref('/privacy'), label: m.legal_privacy() }
	]);
</script>

<footer class="bg-muted/30 border-t">
	<div
		class="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-6 text-sm md:flex-row md:items-center md:justify-between"
	>
		<div class="space-y-1">
			<p class="font-medium">SubTrack</p>
			<p class="text-muted-foreground">{copy.caption}</p>
		</div>
		<nav
			aria-label={locale === 'ja' ? 'フッター' : 'Footer'}
			class="flex flex-wrap items-center gap-x-4 gap-y-2"
		>
			{#each links as link (link.href)}
				<a
					class="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
					href={link.href}
				>
					{link.label}
				</a>
			{/each}
		</nav>
	</div>
</footer>
