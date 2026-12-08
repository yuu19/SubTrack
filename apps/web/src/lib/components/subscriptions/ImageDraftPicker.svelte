<script lang="ts">
	import { onDestroy } from 'svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import {
		extractionSchema,
		imageTypes,
		maxImageBytes,
		maxContractDraftsPerAccountPerDay,
		type ImageDraft
	} from '@subtrack/schemas/subscription-image-draft';
	let {
		ja,
		onSelect,
		onEnterManually
	}: {
		ja: boolean;
		onSelect: (draft: ImageDraft) => void;
		onEnterManually: () => void;
	} = $props();
	const id = $props.id();
	let fileInput: HTMLInputElement;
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
					? '画像の読み取り上限に達しました。'
					: 'You’ve reached the image reading limit.';
				return;
			}
			if (!response.ok) throw new Error();
			const { contracts } = extractionSchema.parse(await response.json());
			if (contracts.length === 1) onSelect(contracts[0]);
			else if (contracts.length) candidates = contracts;
			else
				message = ja
					? '契約が見つかりませんでした。サービス名や料金が写っている画像を選び直してください。'
					: 'No subscription found. Choose an image that shows the service name or price.';
		} catch {
			message = ja
				? '画像を読み取れませんでした。文字がはっきり写っている画像を選び直してください。'
				: 'We couldn’t read the image. Choose an image with clear text.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-2 rounded-lg border p-3">
	<h3 class="font-medium">
		{ja ? 'スクリーンショットから自動入力' : 'Fill in details from a screenshot'}
	</h3>
	<p id="{id}-description" class="text-sm">
		{ja
			? '契約画面や領収書の画像から、サービス名・継続料金・次回請求日などをAIが読み取ります。内容を確認してから登録できます。'
			: 'AI reads details such as the service name, recurring price, and next billing date from a subscription screen or receipt. You can review the details before saving.'}
	</p>
	<p id="{id}-privacy" class="text-muted-foreground text-xs">
		{ja
			? '選んだ画像はOpenAIに送信されます。氏名や注文番号など、登録に不要な情報は切り取ってください。'
			: 'The selected image is sent to OpenAI. Crop out details you don’t need, such as your name or order number.'}
	</p>
	<div class="flex flex-wrap items-center gap-2">
		<Button
			type="button"
			variant="outline"
			aria-describedby="{id}-description {id}-privacy {id}-limit"
			disabled={busy}
			onclick={() => fileInput.click()}
		>
			{ja ? '画像を選ぶ' : 'Choose image'}
		</Button>
		<span id="{id}-limit" class="text-muted-foreground text-xs">
			{ja
				? `1日${maxContractDraftsPerAccountPerDay}回まで（UTC）`
				: `Up to ${maxContractDraftsPerAccountPerDay} attempts per UTC day`}
		</span>
	</div>
	<input
		id="subscription-image"
		bind:this={fileInput}
		type="file"
		accept={imageTypes.join(',')}
		onchange={readImage}
		hidden
	/>
	<p role="status" class="text-sm empty:m-0">
		{busy ? (ja ? '画像を読み取っています…' : 'Reading image…') : message}
	</p>
	{#if message}
		<Button type="button" variant="ghost" onclick={onEnterManually}>
			{ja ? '手入力で続ける' : 'Continue manually'}
		</Button>
	{/if}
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
