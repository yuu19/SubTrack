<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		extractionSchema,
		imageTypes,
		maxImageBytes,
		type ImageDraft
	} from '@subtrack/schemas/subscription-image-draft';
	let { ja, onSelect }: { ja: boolean; onSelect: (draft: ImageDraft) => void } = $props();
	let busy = $state(false);
	let message = $state('');
	let candidates = $state<ImageDraft[]>([]);
	const controller = new AbortController();
	onDestroy(() => controller.abort());

	async function readImage(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || busy) return;
		candidates = [];
		message = '';
		if (!imageTypes.includes(file.type) || file.size > maxImageBytes) {
			message = ja
				? '4 MiB以下のPNG・JPEG・WebPを選んでください。'
				: 'Choose a PNG, JPEG or WebP up to 4 MiB.';
			return;
		}
		busy = true;
		try {
			const response = await fetch('/api/subscriptions/image-draft', {
				method: 'POST',
				body: file,
				signal: controller.signal
			});
			if (response.status === 429) {
				message = ja
					? '画像の読み取り上限に達しました。手入力で登録できます。'
					: 'Image reading limit reached. You can enter the details manually.';
				return;
			}
			if (!response.ok) throw new Error();
			const { contracts } = extractionSchema.parse(await response.json());
			if (contracts.length === 1) onSelect(contracts[0]);
			else if (contracts.length) candidates = contracts;
			else
				message = ja
					? '契約を見つけられませんでした。手入力で登録できます。'
					: 'No contract found. You can enter the details manually.';
		} catch {
			message = ja
				? '読み取れませんでした。手入力で登録できます。'
				: 'Image could not be read. You can enter the details manually.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-2 rounded-lg border p-3">
	<label class="block font-medium" for="subscription-image"
		>{ja ? '契約画像から入力' : 'Fill from a subscription image'}</label
	>
	<p class="text-muted-foreground text-xs">
		{ja
			? '選んだ画像をOpenAIに送信します。不要な個人情報は切り取ってください。1日3回まで（UTC）。'
			: 'Your selected image is sent to OpenAI. Crop out unnecessary personal details. Three attempts per UTC day.'}
	</p>
	<input
		id="subscription-image"
		type="file"
		accept={imageTypes.join(',')}
		disabled={busy}
		onchange={readImage}
	/>
	<p role="status">{busy ? (ja ? '読み取り中…' : 'Reading…') : message}</p>
	{#if candidates.length}
		<p>{ja ? '登録する契約を1件選んでください。' : 'Select one contract to register.'}</p>
		{#each candidates as item, index (index)}
			<button type="button" class="block rounded border px-3 py-2" onclick={() => onSelect(item)}
				>{index + 1}. {item.serviceName ?? '—'}
				{item.planName ?? ''}
				{item.recurringAmount ?? ''}
				{item.currency ?? ''}</button
			>
		{/each}
	{/if}
</div>
