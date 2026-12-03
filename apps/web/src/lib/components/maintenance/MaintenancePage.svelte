<script lang="ts">
	import { localizePathname } from '@subtrack/domain/locale-routing';
	import type { AppLocale } from '@subtrack/domain/constant';
	import './maintenance-page.css';

	let { locale, pathname, resumeAt }: { locale: AppLocale; pathname: string; resumeAt?: string } =
		$props();
	const ja = $derived(locale === 'ja');
	const safePath = $derived(
		pathname.startsWith('/') && !pathname.startsWith('//') ? pathname : '/'
	);
	const resumeLabel = $derived(
		resumeAt
			? new Intl.DateTimeFormat(ja ? 'ja-JP' : 'en-GB', {
					dateStyle: 'long',
					timeStyle: 'short',
					timeZone: 'Asia/Tokyo',
					hourCycle: 'h23'
				}).format(new Date(resumeAt))
			: ''
	);
</script>

<main class="maintenance">
	<div class="maintenance-inner">
		<header class="maintenance-header">
			<span class="maintenance-brand">SubTrack</span>
			<nav aria-label={ja ? '表示言語' : 'Language'}>
				<a
					href={localizePathname(safePath, 'ja')}
					lang="ja"
					aria-current={ja ? 'true' : undefined}
					data-sveltekit-reload>日本語</a
				>
				<span aria-hidden="true"> / </span>
				<a
					href={localizePathname(safePath, 'en')}
					lang="en"
					aria-current={!ja ? 'true' : undefined}
					data-sveltekit-reload>English</a
				>
			</nav>
		</header>
		<section class="maintenance-card" aria-labelledby="maintenance-title">
			<h1 id="maintenance-title">
				{ja ? 'ただいまメンテナンス中です' : 'SubTrack is undergoing maintenance'}
			</h1>
			<p>
				{ja
					? '作業が終わるまでしばらくお待ちください。'
					: 'Please check back once maintenance is complete.'}
			</p>
			{#if resumeAt}
				<dl class="maintenance-resume">
					<dt>{ja ? 'サービス再開予定' : 'Expected resumption'}</dt>
					<dd><time datetime={resumeAt}>{resumeLabel} JST</time></dd>
				</dl>
				<p class="maintenance-note">
					{ja ? '作業状況により前後する場合があります。' : 'The estimated time may change.'}
				</p>
			{/if}
			<a class="maintenance-reload" href={safePath} data-sveltekit-reload
				>{ja ? '再読み込み' : 'Reload'}</a
			>
		</section>
	</div>
</main>
