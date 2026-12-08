<script lang="ts">
	import { onDestroy } from 'svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import { readSubscriptionEmailExcerpt } from '$lib/client/subscription-email-excerpt';
	import {
		extractionSchema,
		maxContractDraftsPerAccountPerDay,
		type ImageDraft
	} from '@subtrack/schemas/subscription-image-draft';
	import { maxEmailExcerptLength, maxEmlFiles } from '@subtrack/schemas/subscription-email-draft';

	let {
		ja,
		candidates,
		onExtracted,
		onSelect
	}: {
		ja: boolean;
		candidates: ImageDraft[];
		onExtracted: (drafts: ImageDraft[]) => void;
		onSelect: (draft: ImageDraft, index: number) => void;
	} = $props();

	const id = $props.id();
	const controller = new AbortController();
	onDestroy(() => controller.abort());
	let fileInput: HTMLInputElement;
	let excerpts = $state<{ index: number; name: string; text: string; truncated: boolean }[]>([]);
	let status = $state<'idle' | 'reading' | 'extracting'>('idle');
	let message = $state('');
	let skipped = $state(0);
	let allowReplacement = $state(false);
	const busy = $derived(status !== 'idle');
	const canExtract = $derived(
		!busy && excerpts.some(({ text }) => text.trim()) && (!candidates.length || allowReplacement)
	);

	async function readFiles(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (busy || files.length === 0) return;
		message = '';
		if (files.length > maxEmlFiles) {
			message = ja
				? `一度に選べるファイルは${maxEmlFiles}件までです。`
				: `Choose up to ${maxEmlFiles} files at a time.`;
			return;
		}
		allowReplacement = false;
		status = 'reading';
		const readable = [];
		for (const [index, file] of files.entries()) {
			const excerpt = await readSubscriptionEmailExcerpt(file);
			if (controller.signal.aborted) return;
			if (excerpt) readable.push({ index, name: file.name, ...excerpt });
		}
		excerpts = readable;
		skipped = files.length - readable.length;
		status = 'idle';
	}

	async function extract() {
		if (!canExtract) return;
		const selected = excerpts.map(({ text }) => text.trim()).filter(Boolean);
		status = 'extracting';
		message = '';
		try {
			const response = await fetch('/api/subscriptions/email-draft', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ excerpts: selected }),
				signal: controller.signal
			});
			if (response.status === 429) {
				message = ja
					? 'AI読み取りの利用上限に達しました。'
					: 'You’ve reached the AI extraction limit.';
				return;
			}
			if (!response.ok) throw new Error();
			const { contracts } = extractionSchema.parse(await response.json());
			if (controller.signal.aborted) return;
			if (contracts.length) {
				excerpts = [];
				skipped = 0;
				allowReplacement = false;
				onExtracted(contracts);
			} else {
				message = ja ? '契約候補は見つかりませんでした。' : 'No subscriptions found.';
			}
		} catch {
			if (!controller.signal.aborted) {
				message = ja
					? '読み取れませんでした。もう一度お試しください。'
					: 'Could not extract details. Try again.';
			}
		} finally {
			status = 'idle';
		}
	}
</script>

<div class="space-y-3 rounded-lg border p-3">
	<h3 class="font-medium">
		{ja ? '請求メールから契約を検出' : 'Find subscriptions in billing emails'}
	</h3>
	<p id="{id}-files" class="text-muted-foreground text-sm">
		{ja
			? `1 MiB以下の.emlファイルを${maxEmlFiles}件まで選べます。`
			: `Choose up to ${maxEmlFiles} .eml files, 1 MiB each.`}
	</p>
	<p id="{id}-limit" class="text-muted-foreground text-xs">
		{ja
			? `読み取りは画像とメールを合わせて1日${maxContractDraftsPerAccountPerDay}回まで（UTC）です。メールは複数件をまとめて送っても1回分です。`
			: `Images and emails share ${maxContractDraftsPerAccountPerDay} attempts per UTC day. A batch of emails counts as one attempt.`}
	</p>
	<Button
		type="button"
		variant="outline"
		aria-describedby="{id}-files {id}-limit"
		disabled={busy}
		onclick={() => fileInput.click()}
	>
		{ja ? 'メールファイルを選ぶ' : 'Choose email files'}
	</Button>
	<input
		bind:this={fileInput}
		type="file"
		accept=".eml,message/rfc822"
		multiple
		onchange={readFiles}
		hidden
	/>
	{#if skipped > 0}
		<p role="status" class="text-sm">
			{ja
				? `${skipped}件のメールを読み取れませんでした。`
				: `${skipped} email file(s) could not be read.`}
		</p>
	{/if}
	{#if excerpts.length}
		<p id="{id}-privacy" class="text-muted-foreground text-sm">
			{ja
				? '下の抜粋を確認し、氏名や住所などを削除してください。入力欄に残した内容をOpenAIに送信します。'
				: 'Review the excerpts and remove details such as names and addresses. Text left in the fields is sent to OpenAI.'}
		</p>
		{#each excerpts as excerpt (excerpt.index)}
			<label class="block space-y-1 text-sm">
				<span class="block break-all">{excerpt.name}</span>
				{#if excerpt.truncated}
					<span class="text-muted-foreground block text-xs">
						{ja
							? '長いメールの一部を省略しています。必要な情報が抜粋に含まれているか確認してください。'
							: 'Parts of this long email were omitted. Check that the excerpt contains the details you need.'}
					</span>
				{/if}
				<textarea
					class="border-input bg-background min-h-24 w-full rounded-md border p-2"
					bind:value={excerpt.text}
					maxlength={maxEmailExcerptLength}
					disabled={busy}
				></textarea>
			</label>
		{/each}
		{#if candidates.length}
			<label class="flex items-start gap-2 text-sm">
				<input type="checkbox" class="mt-1" bind:checked={allowReplacement} disabled={busy} />
				{ja
					? '新しい候補が見つかったら、未登録の候補を置き換える'
					: 'Replace unsaved candidates if new subscriptions are found'}
			</label>
		{/if}
		<Button
			type="button"
			aria-describedby="{id}-privacy {id}-limit"
			disabled={!canExtract}
			onclick={extract}
		>
			{ja ? '抜粋を送信して検出' : 'Send excerpts and detect'}
		</Button>
	{/if}
	<p role="status" class="text-sm empty:hidden">
		{status === 'reading'
			? ja
				? 'メールファイルを読み込んでいます…'
				: 'Reading email files…'
			: status === 'extracting'
				? ja
					? '契約候補を探しています…'
					: 'Finding subscriptions…'
				: message}
	</p>
	{#if candidates.length}
		<p class="text-sm">
			{ja ? '確認する契約を選んでください。' : 'Choose a subscription to review.'}
		</p>
		<ul class="space-y-2">
			{#each candidates as candidate, index (candidate)}
				<li>
					<button
						type="button"
						class="hover:bg-muted block w-full rounded border px-3 py-2 text-left text-sm"
						disabled={busy}
						onclick={() => onSelect(candidate, index)}
					>
						{candidate.serviceName ?? (ja ? 'サービス名不明' : 'Unknown service')}
						{candidate.planName ?? ''}
						{candidate.recurringAmount ?? ''}
						{candidate.currency ?? ''}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
