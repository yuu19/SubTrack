<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const ja = $derived(data.locale === 'ja');
	let ids = $state<number[]>([]);
	let pending = $state(false);
	let approved = $state(false);
	let failed = $state(false);
	const format = (amount: number, currency: string) =>
		new Intl.NumberFormat(ja ? 'ja-JP' : 'en', { style: 'currency', currency }).format(amount);
	const cycle = (value: string) =>
		({
			monthly: ja ? '毎月' : 'Monthly',
			quarterly: ja ? '3か月ごと' : 'Quarterly',
			yearly: ja ? '毎年' : 'Yearly'
		})[value] ?? value;

	async function submit() {
		if (pending || !ids.length) return;
		pending = true;
		failed = false;
		try {
			const response = await fetch(data.endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ candidateIds: ids })
			});
			if (response.status !== 204) throw new Error();
			approved = true;
		} catch {
			failed = true;
		} finally {
			pending = false;
		}
	}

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
	<p class="text-muted-foreground text-sm">SubTrack · {ja ? '検証環境' : 'Staging'}</p>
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
		{#if approved || data.review.approvedIds}
			<p role="status">
				{ja
					? '選択した候補を承認しました。この時点ではまだ登録されていません。ChatGPTに戻って登録を続けてください。'
					: 'The selected candidates are approved but not yet saved. Return to ChatGPT to finish importing them.'}
			</p>
		{:else}
			<p>
				{ja
					? '登録を許可する候補だけを選んでください。承認は候補の作成から15分間有効です。'
					: 'Select only the subscriptions you want to allow. The review link expires 15 minutes after preparation.'}
			</p>
			<form
				onsubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
				class="space-y-5"
			>
				<fieldset disabled={pending} class="divide-border divide-y">
					<legend class="mb-2 text-sm font-medium">{ja ? '登録候補' : 'Candidates'}</legend>
					{#each data.review.candidates as item (item.id)}
						<label class="flex min-h-12 items-start gap-3 py-3">
							<input
								type="checkbox"
								bind:group={ids}
								value={item.id}
								class="mt-1 size-5 shrink-0"
							/>
							<span class="min-w-0 break-words">
								<span class="block font-medium"
									>{item.serviceName}{item.planName ? ' · ' + item.planName : ''}</span
								>
								<span class="block text-sm"
									>{format(item.amount, item.currency)} · {cycle(item.cycle)}</span
								>
								<span class="text-muted-foreground block text-sm"
									>{ja ? '次回請求：' : 'Next charge: '}{item.nextBillingDate}</span
								>
								<span class="text-muted-foreground block text-sm">
									{ja ? '請求日：' : 'Billing day: '}{item.billingDay ??
										(ja ? '月末' : 'Last day of the month')}
								</span>
								{#if item.firstPaymentDate}
									<span class="text-muted-foreground block text-sm"
										>{ja ? '初回支払日：' : 'First payment: '}{item.firstPaymentDate}</span
									>
								{/if}
							</span>
						</label>
					{/each}
				</fieldset>
				<Button type="submit" disabled={pending || !ids.length}>
					{ja ? `${ids.length}件の登録を許可` : `Approve ${ids.length} for import`}
				</Button>
			</form>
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
