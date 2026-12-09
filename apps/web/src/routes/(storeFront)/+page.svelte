<script lang="ts">
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import GoogleAuthButton from '$lib/components/GoogleAuthButton.svelte';
	import { landingHref } from '$lib/content/landing-links';
	import { landingPageCopy } from '$lib/content/landing-page';
	import { resolveLocale } from '$lib/locale';
	import { getLocalizedSeoLinks } from '@subtrack/domain/locale-routing';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ArrowRight, ChevronDown } from 'lucide-svelte';
	import type { PageProps } from './$types';

	const { data }: PageProps = $props();

	const locale = $derived(resolveLocale(getLocale()));
	const copy = $derived(landingPageCopy[locale]);
	const cta = $derived(data.notificationSubscriptionId ? copy.hero.notificationCta : copy.hero.cta);
	const seoLinks = $derived(getLocalizedSeoLinks('/', locale));
	const imageStem = `${base}/images/landing/hero-subscriptions`;
	const screenshot = $derived(`${imageStem}-real-${locale}.webp`);
	const mobileScreenshot = $derived(`${imageStem}-mobile-${locale}.webp`);
	const socialImage = $derived(new URL(screenshot, seoLinks.canonical).href);
	const href = (path: string) => landingHref(path, locale, base, page.url);
</script>

<svelte:head>
	<title>{copy.headTitle}</title>
	<meta name="description" content={copy.headDescription} />
	<link rel="canonical" href={seoLinks.canonical} />
	{#each seoLinks.alternates as alternate (alternate.hreflang)}
		<link rel="alternate" hreflang={alternate.hreflang} href={alternate.href} />
	{/each}
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="SubTrack" />
	<meta property="og:locale" content={locale === 'ja' ? 'ja_JP' : 'en_US'} />
	<meta property="og:url" content={seoLinks.canonical} />
	<meta property="og:title" content={copy.headTitle} />
	<meta property="og:description" content={copy.headDescription} />
	<meta property="og:image" content={socialImage} />
	<meta property="og:image:width" content="1664" />
	<meta property="og:image:height" content="1040" />
	<meta property="og:image:alt" content={copy.hero.imageAlt} />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<main id="landing-main" tabindex="-1" class="landing bg-background text-foreground">
	<section id="start" class="hero">
		<div class="wrap hero-grid">
			<div class="hero-copy">
				<h1>{copy.hero.title[0]} <span>{copy.hero.title[1]}</span></h1>
				<p class="hero-lead">{copy.hero.description}</p>
				<div class="start-action">
					<GoogleAuthButton
						label={cta}
						notificationSubscriptionId={data.notificationSubscriptionId}
					/>
				</div>
				<p class="start-note">{copy.hero.note}</p>
				<a class="text-link" href={href('/demo')}>
					{copy.hero.demo}
					<ArrowRight class="size-4 shrink-0" aria-hidden="true" />
				</a>
			</div>

			<figure class="lp-hero-screenshot">
				<div class="preview">
					<div class="preview-bar" aria-hidden="true">
						<span class="preview-label"
							><span class="preview-mark"></span>{copy.hero.screenshot}</span
						>
					</div>
					<picture>
						<source media="(max-width: 639px)" srcset={mobileScreenshot} width="780" height="488" />
						<img
							src={screenshot}
							alt={copy.hero.imageAlt}
							width="1664"
							height="1040"
							fetchpriority="high"
							decoding="async"
						/>
					</picture>
				</div>
				<figcaption>{copy.hero.caption}</figcaption>
			</figure>
		</div>
	</section>

	<section id="features" class="wrap section split" aria-labelledby="features-title">
		<h2 id="features-title">{copy.features.title}</h2>
		<ol class="ledger-list">
			{#each copy.features.items as item, index (item.heading)}
				<li>
					<span class="step-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
					<div>
						<h3>{item.heading}</h3>
						<p>{item.description}</p>
						{#if index === 1}
							<a class="text-link" href={href('/push')}>{copy.features.pushGuide}</a>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	</section>

	<section id="pricing" class="band" aria-labelledby="pricing-title">
		<div class="wrap section split">
			<h2 id="pricing-title">{copy.pricing.title}</h2>
			<div>
				<div class="pricing-grid">
					<section class="plan">
						<h3>Free</h3>
						<p class="price">{copy.pricing.freePrice}</p>
						<p>{copy.pricing.freeDescription}</p>
					</section>
					<section class="plan premium">
						<h3>Premium</h3>
						<dl class="payment-options">
							<div>
								<dt>{copy.pricing.monthly.label}</dt>
								<dd>{copy.pricing.monthly.price}</dd>
							</div>
							<div>
								<dt>{copy.pricing.lifetime.label}</dt>
								<dd>{copy.pricing.lifetime.price}</dd>
							</div>
						</dl>
						<p>{copy.pricing.premiumDescription}</p>
					</section>
				</div>
				<p class="pricing-note">{copy.pricing.note}</p>
				<a class="text-link" href={href('/commercial-transactions')}>{copy.pricing.termsLink}</a>
			</div>
		</div>
	</section>

	<section class="wrap section split" aria-labelledby="privacy-title">
		<h2 id="privacy-title">{copy.privacy.title}</h2>
		<div>
			<p class="blurb">{copy.privacy.description}</p>
			<a class="text-link" href={href('/privacy')}>{copy.privacy.link}</a>
		</div>
	</section>

	<section id="faq" class="wrap section split faq" aria-labelledby="faq-title">
		<div>
			<h2 id="faq-title">{copy.faq.title}</h2>
			<a class="text-link" href={href('/faq')}>{copy.faq.more}</a>
		</div>
		<div>
			{#each copy.faq.items as item (item.question)}
				<details>
					<summary
						>{item.question}<ChevronDown class="size-5 shrink-0" aria-hidden="true" /></summary
					>
					<p>{item.answer}</p>
					{#if item.link}
						<a class="text-link" href={href(item.link.href)}>{item.link.label}</a>
					{/if}
				</details>
			{/each}
		</div>
	</section>

	<section class="band" aria-labelledby="final-title">
		<div class="wrap section final">
			<div>
				<h2 id="final-title">{copy.final.title}</h2>
				<p class="blurb">{copy.final.description}</p>
			</div>
			<div class="start-action">
				<GoogleAuthButton
					label={cta}
					notificationSubscriptionId={data.notificationSubscriptionId}
				/>
			</div>
		</div>
	</section>
</main>

<style>
	.landing {
		--lp-soft: color-mix(in oklab, var(--primary) 4%, var(--background));
		--lp-line: color-mix(in oklab, var(--foreground) 16%, var(--background));
		--lp-accent: color-mix(in oklab, var(--primary) 60%, var(--foreground));
		--lp-secondary: color-mix(in oklab, var(--foreground) 75%, var(--background));
	}
	:global(.dark) .landing {
		--lp-soft: color-mix(in oklab, var(--primary) 8%, var(--background));
	}
	.wrap {
		width: min(100% - clamp(2rem, 7vw, 7rem), 74rem);
		margin-inline: auto;
	}
	.hero {
		background: var(--lp-soft);
		border-bottom: 1px solid var(--lp-line);
	}
	.hero-grid {
		display: grid;
		align-items: center;
		padding-block: clamp(2.25rem, 6.3vw, 5.75rem);
		gap: clamp(1.75rem, 4vw, 3.75rem);
	}
	h1,
	h2,
	h3 {
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	h1 {
		font-size: clamp(2.125rem, 4.05vw, 3.75rem);
		line-height: 1.14;
		letter-spacing: -0.04em;
	}
	h1 span {
		display: block;
	}
	h2 {
		font-size: clamp(1.5rem, 2.7vw, 2.25rem);
		line-height: 1.27;
		letter-spacing: -0.03em;
	}
	h3 {
		font-size: 1.0625rem;
		line-height: 1.4;
	}
	.hero-lead {
		margin: 1rem 0 1.5rem;
		font-size: clamp(1rem, 1.35vw, 1.125rem);
		max-inline-size: 36ch;
		color: var(--lp-secondary);
		line-height: 1.75;
	}
	:global(html[lang='ja']) .hero-lead {
		max-inline-size: 26em;
	}
	.start-action {
		inline-size: min(100%, 16rem);
	}
	.start-action :global(button) {
		min-height: 44px;
	}
	.start-note,
	figcaption,
	.pricing-note {
		color: var(--lp-secondary);
		font-size: 0.875rem;
		line-height: 1.65;
	}
	.start-note {
		margin-top: 0.625rem;
	}
	.text-link {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		color: var(--lp-accent);
		font-size: 0.9rem;
		font-weight: 600;
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.2em;
	}
	.text-link:hover {
		text-decoration-thickness: 2px;
	}
	.landing :is(a, summary):focus-visible,
	.landing :global(button:focus-visible) {
		outline: 2px solid var(--lp-accent);
		outline-offset: 3px;
		border-radius: 3px;
	}
	section[id] {
		scroll-margin-top: 5rem;
	}
	.preview {
		border: 1px solid var(--lp-line);
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--background);
	}
	.preview-bar {
		min-height: 2.625rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding-inline: clamp(0.75rem, 2vw, 1.125rem);
		border-bottom: 1px solid var(--lp-line);
		font-size: 0.8125rem;
		letter-spacing: 0.01em;
		font-weight: 650;
	}
	.preview-label {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.preview-mark {
		inline-size: 0.25rem;
		block-size: 0.9rem;
		background: var(--primary);
	}
	.preview img {
		display: block;
		inline-size: 100%;
		block-size: auto;
	}
	figcaption {
		padding-top: 0.5rem;
	}
	.section {
		padding-block: clamp(2rem, 5vw, 4.5rem);
	}
	.split {
		display: grid;
		gap: 1.25rem;
	}
	.ledger-list {
		list-style: none;
		padding: 0;
	}
	.ledger-list li {
		display: grid;
		grid-template-columns: 2.4rem minmax(0, 1fr);
		gap: 0.5rem;
		padding-block: 1rem;
		border-top: 1px solid var(--lp-line);
	}
	.step-number {
		font-variant-numeric: tabular-nums;
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--lp-accent);
		padding-top: 0.125rem;
	}
	.ledger-list p,
	.plan p:not(.price),
	.blurb,
	details p {
		margin-top: 0.375rem;
		line-height: 1.75;
		color: var(--lp-secondary);
		max-inline-size: 62ch;
	}
	.band {
		background: var(--lp-soft);
		border-block: 1px solid var(--lp-line);
	}
	.pricing-grid {
		display: grid;
		gap: 0 1.375rem;
	}
	.plan {
		border-top: 2px solid var(--lp-line);
		padding-block: 0.875rem;
		min-width: 0;
	}
	.premium {
		border-top-color: var(--lp-accent);
	}
	.price {
		margin-block: 0.375rem 0.625rem;
		font-size: 1.875rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.payment-options {
		margin-block: 0.375rem 0.625rem;
	}
	.payment-options div {
		display: flex;
		flex-wrap: wrap;
		column-gap: 1rem;
		justify-content: space-between;
		align-items: baseline;
		padding-block: 0.375rem;
		border-bottom: 1px solid var(--lp-line);
	}
	.payment-options dt {
		font-size: 0.875rem;
		color: var(--lp-secondary);
	}
	.payment-options dd {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.faq {
		border-top: 1px solid var(--lp-line);
	}
	details {
		border-bottom: 1px solid var(--lp-line);
	}
	details:first-child {
		border-top: 1px solid var(--lp-line);
	}
	details[open] {
		padding-bottom: 0.875rem;
	}
	details[open] summary :global(svg) {
		transform: rotate(180deg);
	}
	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding-block: 0.75rem;
		min-height: 44px;
		cursor: pointer;
		list-style: none;
		font-weight: 600;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.final {
		display: grid;
		gap: 1rem;
		align-items: center;
	}
	@media (min-width: 40rem) {
		.pricing-grid {
			grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
		}
		.final {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.final .start-action {
			inline-size: 15rem;
		}
	}
	@media (min-width: 48rem) {
		.hero-grid {
			grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
		}
		.split {
			grid-template-columns: minmax(0, 0.9fr) minmax(0, 2fr);
			gap: clamp(1.5rem, 5vw, 4.75rem);
		}
	}
</style>
