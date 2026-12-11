<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const ja = $derived(data.locale === 'ja');
	const scopes = $derived(new URLSearchParams(data.query).get('scope')?.split(' ') ?? []);
	let pending = $state(false);
	let failed = $state(false);
	let done = $state(false);

	async function submit(accept = true) {
		if (pending) return;
		pending = true;
		failed = false;
		try {
			const routes = {
				login: '/api/auth/sign-in/social',
				consent: '/api/auth/oauth2/consent',
				disconnect: '/api/mcp/disconnect'
			} as const;
			const response = await fetch(routes[data.step], {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				redirect: 'error',
				body: JSON.stringify(
					data.step === 'login'
						? { provider: 'google', oauth_query: data.query }
						: data.step === 'consent'
							? { accept, oauth_query: data.query }
							: {}
				)
			});
			if (!response.ok) throw new Error();
			if (data.step === 'disconnect') {
				done = true;
				return;
			}
			const result: { url: string } = await response.json();
			const target = new URL(result.url, window.location.origin);
			if (
				target.origin !== window.location.origin &&
				!(data.step === 'login' && target.origin === 'https://accounts.google.com') &&
				!(data.step === 'consent' && target.origin === 'https://chatgpt.com')
			)
				throw new Error();
			window.location.assign(target.href);
		} catch {
			failed = true;
		} finally {
			pending = false;
		}
	}
</script>

<svelte:head>
	<title>{ja ? 'ChatGPTとの連携' : 'Connect ChatGPT'} | SubTrack</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main lang={data.locale} class="mx-auto mt-12 max-w-md space-y-5 px-6 pb-12">
	<p class="text-muted-foreground text-sm font-medium">SubTrack</p>
	<h1 class="text-2xl font-semibold">
		{data.step === 'disconnect'
			? ja
				? 'ChatGPTとの連携を解除'
				: 'Disconnect ChatGPT'
			: ja
				? 'ChatGPTとの連携'
				: 'Connect ChatGPT'}
	</h1>
	{#if data.account}<p class="text-muted-foreground text-sm break-all">{data.account}</p>{/if}
	{#if data.step === 'login'}
		<p>
			{ja
				? '連携するSubTrackアカウントにログインしてください。'
				: 'Sign in to the SubTrack account you want to connect.'}
		</p>
		<Button disabled={pending} onclick={() => submit()}
			>{ja ? 'Googleでログイン' : 'Sign in with Google'}</Button
		>
	{:else if data.step === 'consent'}
		<p>{ja ? 'ChatGPTに次の操作を許可しますか？' : 'Allow ChatGPT to do the following?'}</p>
		<ul class="list-disc space-y-1 pl-5">
			{#if scopes.includes('mcp:profile')}<li>
					{ja
						? '連携中のアカウント名とメールアドレスを確認'
						: 'Confirm the connected account name and email address'}
				</li>{/if}
			{#if scopes.includes('mcp:preview')}<li>
					{ja
						? '契約候補の入力を検証し、登録済み契約と照合'
						: 'Validate subscription candidates and check for possible matches'}
				</li>{/if}
			{#if scopes.includes('mcp:create')}<li>
					{ja
						? 'SubTrackの画面で承認した契約候補だけを登録'
						: 'Save only the subscription candidates you approve in SubTrack'}
				</li>{/if}
		</ul>
		<p class="text-muted-foreground text-sm">
			{scopes.includes('mcp:create')
				? ja
					? 'ここでの連携許可だけでは登録されません。既存の契約の編集・削除もできません。'
					: 'Connecting does not save anything. Existing subscriptions cannot be edited or deleted.'
				: ja
					? '契約の登録・編集・削除はできません。'
					: 'This does not allow creating, editing, or deleting subscriptions.'}
		</p>
		<div class="flex flex-wrap gap-3">
			<Button disabled={pending} onclick={() => submit()}
				>{ja ? '連携を許可' : 'Allow access'}</Button
			>
			<Button variant="outline" disabled={pending} onclick={() => submit(false)}
				>{ja ? 'キャンセル' : 'Cancel'}</Button
			>
		</div>
	{:else if done}
		<p role="status">{ja ? '連携を解除しました。' : 'ChatGPT was disconnected.'}</p>
	{:else}
		<p>
			{ja
				? 'ログイン中のアカウントについて、ChatGPTからのアクセスを停止します。'
				: 'Stop ChatGPT from accessing the SubTrack account you are signed in to.'}
		</p>
		<Button disabled={pending} onclick={() => submit()}>{ja ? '連携を解除' : 'Disconnect'}</Button>
	{/if}
	{#if pending}<p role="status">{ja ? '処理中…' : 'Working…'}</p>{/if}
	{#if failed}<p role="alert">
			{ja
				? '連携を処理できませんでした。ログイン状態を確認し、もう一度お試しください。'
				: 'Could not complete the request. Check that you are signed in and try again.'}
		</p>{/if}
</main>
