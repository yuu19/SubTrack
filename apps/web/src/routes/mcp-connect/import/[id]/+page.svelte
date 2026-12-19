<script lang="ts">
	import { onMount } from 'svelte';
	import ImportResults from '$lib/components/mcp/ImportResults.svelte';
	import ImportReview from '$lib/components/mcp/ImportReview.svelte';
	import { Button } from '$lib/components/ui/button';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const ja = $derived(data.locale === 'ja');
	let now = $state<number | null>(null);
	onMount(() => {
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const remaining = $derived(
		data.review && now ? Math.ceil((data.review.expiresAt - now) / 60000) : null
	);
	let pending = $state(false);
	let failed = $state(false);
	async function signIn() {
		if (pending) return;
		pending = true;
		failed = false;
		try {
			const callbackURL = window.location.origin + '/mcp-connect/import/' + data.id;
			const response = await fetch('/api/auth/sign-in/social', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL,
					errorCallbackURL: '/mcp-connect/reconnect'
				})
			});
			if (!response.ok) throw new Error();
			const result = (await response.json()) as { url: string };
			const target = new URL(result.url);
			if (target.origin !== 'https://accounts.google.com') throw new Error();
			window.location.assign(target.href);
		} catch {
			failed = true;
			pending = false;
		}
	}
</script>

<svelte:head>
	<title>{ja ? '契約登録の承認' : 'Review subscription import'} | SubTrack</title>
	<meta name="robots" content="noindex" />
</svelte:head>
<main lang={data.locale} class="mx-auto mt-10 max-w-lg space-y-5 px-5 pb-12">
	<p class="text-muted-foreground text-sm">
		SubTrack{#if data.review?.staging}
			· {ja ? '検証環境' : 'Staging'}{/if}
	</p>
	<h1 class="text-2xl font-semibold">{ja ? '契約登録の承認' : 'Review subscription import'}</h1>
	{#if !data.review}
		<p>
			{ja
				? '連携したアカウントでログインしてください。'
				: 'Sign in to the same account you connected.'}
		</p>
		<Button disabled={pending} onclick={signIn}
			>{ja ? 'Googleでログイン' : 'Sign in with Google'}</Button
		>
	{:else}
		<p class="text-sm break-all">{ja ? '登録先：' : 'Save to: '}{data.review.account}</p>
		{#if remaining !== null}
			<p class="text-sm">
				{#if remaining > 0}
					{ja
						? `リンクの有効期限まで残り約${remaining}分`
						: `Link expires in about ${remaining} min`}
				{:else}
					{ja
						? '端末の時刻では期限を過ぎています。再読み込みして状態を確認してください。'
						: 'The link appears to have expired. Reload to check its status.'}
				{/if}
			</p>
		{/if}
		{#if data.review.approvedIds}
			<ImportResults
				{ja}
				candidates={data.review.candidates}
				results={data.review.results}
				staging={data.review.staging}
			/>
		{:else}
			{#key data.id}
				<ImportReview
					{ja}
					endpoint={data.endpoint}
					candidates={data.review.candidates}
					today={data.review.today}
				/>
			{/key}
		{/if}
	{/if}
	{#if failed}
		<p role="alert">
			{ja
				? '処理できませんでした。ページを再読み込みして状態を確認してください。'
				: 'The request could not be completed. Reload to check the current state.'}
		</p>
	{/if}
	<a
		href="/mcp-connect/settings"
		class="text-muted-foreground block text-sm underline underline-offset-4"
	>
		{ja ? 'ChatGPTの連携設定' : 'ChatGPT connection settings'}
	</a>
</main>
