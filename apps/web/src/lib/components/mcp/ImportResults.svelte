<script module lang="ts">
	export type ImportResult = { id: number; status: 'saved' | 'deleted' | 'unconfirmed' };
</script>

<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { tick } from 'svelte';
	import type { Candidate } from './ImportReview.svelte';
	let {
		ja,
		candidates,
		results,
		staging
	}: {
		ja: boolean;
		candidates: Candidate[];
		results: ImportResult[] | null;
		staging: boolean;
	} = $props();
	const saved = $derived(results?.filter((row) => row.status === 'saved').length ?? 0);
	const unknown = $derived(!results?.length || results.some((row) => row.status === 'unconfirmed'));
	let refreshing = $state(false);
	let refreshFailed = $state(false);
	let heading: HTMLHeadingElement;
	async function refreshResults(event: MouseEvent) {
		if (refreshing) return;
		const button = event.currentTarget;
		const focused = document.activeElement === button;
		refreshing = true;
		refreshFailed = false;
		try {
			await invalidateAll();
			await tick();
			// Keep keyboard focus on a still-present refresh control, or move it
			// to the updated heading when all results are confirmed.
			if (focused && !unknown && document.activeElement === document.body) heading?.focus();
		} catch {
			refreshFailed = true;
		} finally {
			refreshing = false;
		}
	}
	const labels = $derived({
		saved: ja ? '登録済み' : 'Saved',
		deleted: ja ? '登録後に削除済み' : 'Deleted after import',
		unconfirmed: ja ? '登録未確認' : 'Not confirmed'
	});
</script>

<section class="space-y-3">
	<h2
		id="mcp-import-results-heading"
		bind:this={heading}
		class="font-semibold"
		role="status"
		tabindex="-1"
	>
		{ja ? '承認済み' : 'Approved'}
		{#if results?.length}
			· {ja ? `${results.length}件中${saved}件が登録済み` : `${saved} of ${results.length} saved`}
		{/if}
	</h2>
	{#if results?.length}
		<p class="text-muted-foreground text-sm">
			{ja ? 'サービス名とプランは承認時の内容です。' : 'Names and plans are shown as approved.'}
		</p>
		<ul class="divide-y">
			{#each results as row (row.id)}
				{@const item = candidates.find((candidate) => candidate.id === row.id)}
				<li class="flex justify-between gap-2 py-3 text-sm">
					<span class="min-w-0 break-words"
						>#{row.id} {item?.serviceName} {item?.planName ?? ''}</span
					>
					<strong class="shrink-0">{labels[row.status]}</strong>
				</li>
			{/each}
		</ul>
	{/if}
	{#if unknown}
		<p>
			{ja
				? '登録未確認の候補は、ChatGPTで結果を確認してください。未実行の場合や通信が途切れた場合は、期限内に同じ候補のまま登録を続けてください。'
				: 'Check unconfirmed results in ChatGPT. If you have not run the import or the connection was interrupted, continue with the same batch before it expires.'}
		</p>
		<button
			type="button"
			class="min-h-11 underline"
			aria-disabled={refreshing}
			aria-busy={refreshing}
			onclick={refreshResults}
		>
			{ja ? '登録結果を更新' : 'Refresh results'}
		</button>
		{#if refreshFailed}
			<p role="alert">
				{ja
					? '結果を確認できませんでした。もう一度お試しください。'
					: 'Could not check results. Try again.'}
			</p>
		{/if}
	{/if}
	{#if !staging}
		<a class="block underline" href={ja ? '/ja/subscriptions' : '/en/subscriptions'}>
			{ja ? 'サブスク一覧を確認' : 'View subscriptions'}
		</a>
	{/if}
</section>
