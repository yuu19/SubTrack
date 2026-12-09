<script lang="ts">
	import DownloadIcon from '@lucide/svelte/icons/download';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import ShareIcon from '@lucide/svelte/icons/share';
	import SmartphoneIcon from '@lucide/svelte/icons/smartphone';
	import SquarePlusIcon from '@lucide/svelte/icons/square-plus';
	import XIcon from '@lucide/svelte/icons/x';
	import Button from '$lib/components/ui/button/button.svelte';
	import { getLocale } from '$lib/paraglide/runtime';
	import { pwaInstallState, promptPwaInstall, snoozePwaInstall } from './pwa-install';

	let { variant = 'suggestion' }: { variant?: 'suggestion' | 'inline' } = $props();

	const en = $derived(getLocale() === 'en');
	const environment = $derived($pwaInstallState.environment);
	const appleGuide = $derived(environment?.kind === 'apple-install');
	const visible = $derived(
		environment &&
			!environment.standalone &&
			!$pwaInstallState.installedThisSession &&
			(variant === 'inline' ||
				(!$pwaInstallState.snoozed &&
					(appleGuide ||
						$pwaInstallState.promptAvailable ||
						$pwaInstallState.busy ||
						$pwaInstallState.failed)))
	);
	const steps = $derived(
		en
			? [
					'Open the Share menu in your browser.',
					'Choose Add to Home Screen. If shown, leave Open as Web App on.',
					'Open SubTrack from its new Home Screen icon.',
					'In SubTrack, go to Settings → Notifications. Under This device, select Enable push notifications, then tap Allow.'
				]
			: [
					'ブラウザの共有メニューを開く',
					'「ホーム画面に追加」を選ぶ。「Webアプリとして開く」があればオンのまま追加する',
					'ホーム画面のSubTrackアイコンから開く',
					'SubTrackの「設定」→「通知」を開く。「この端末」で「プッシュ通知を有効にする」を押し、端末の確認画面で「許可」を選ぶ'
				]
	);
	const stepIcons = [ShareIcon, SquarePlusIcon, SmartphoneIcon, ExternalLinkIcon];
</script>

{#if visible}
	<section
		aria-label={en ? 'Install SubTrack' : 'SubTrackをインストール'}
		class="space-y-3 {variant === 'suggestion' ? 'rounded-lg border px-4 py-3' : ''}"
	>
		<div class="flex items-start justify-between gap-3">
			<div class="min-w-0 space-y-1">
				<p class="font-medium">
					{appleGuide
						? en
							? 'Add to Home Screen to receive updates'
							: 'ホーム画面に追加して、更新通知を受け取りましょう'
						: en
							? 'Install SubTrack'
							: 'SubTrackをインストール'}
				</p>
				{#if appleGuide}
					<p class="text-muted-foreground text-sm">
						{en
							? 'After adding SubTrack to your Home Screen, open it from its icon and allow notifications.'
							: 'ホーム画面に追加したら、SubTrackのアイコンから開き、通知を許可してください。'}
					</p>
				{:else}
					<p class="text-muted-foreground text-sm">
						{en
							? 'Open SubTrack like an app. Installation is optional for push notifications on supported browsers.'
							: 'アプリのようにSubTrackを開けます。対応ブラウザでは、インストールしなくてもプッシュ通知を利用できます。'}
					</p>
				{/if}
			</div>
			{#if variant === 'suggestion'}
				<Button
					variant="ghost"
					size="icon"
					class="size-11 shrink-0"
					aria-label={en ? 'Dismiss installation suggestion' : 'インストール案内を閉じる'}
					onclick={snoozePwaInstall}
				>
					<XIcon class="size-4" aria-hidden="true" />
				</Button>
			{/if}
		</div>

		{#if appleGuide}
			<ol class="space-y-2 text-sm">
				{#each steps as step, index (step)}
					{@const Icon = stepIcons[index]}
					<li class="flex items-start gap-2">
						<Icon class="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
						<span><span class="sr-only">{index + 1}. </span>{step}</span>
					</li>
				{/each}
			</ol>
			<p class="text-muted-foreground text-sm">
				{en
					? 'Push requires iOS/iPadOS 16.4 or later. Menus vary by browser; if the option is missing, try Safari. You can keep using email reminders instead.'
					: 'プッシュ通知にはiOS／iPadOS 16.4以降が必要です。メニューが見つからない場合はSafariでお試しください。インストールせず、メール通知も続けられます。'}
			</p>
		{:else if $pwaInstallState.promptAvailable || $pwaInstallState.busy}
			<Button
				variant="outline"
				class="min-h-11"
				disabled={$pwaInstallState.busy}
				onclick={promptPwaInstall}
			>
				<DownloadIcon class="size-4" aria-hidden="true" />
				{$pwaInstallState.busy
					? en
						? 'Opening installation…'
						: 'インストール画面を表示中…'
					: en
						? 'Install'
						: 'インストールする'}
			</Button>
		{:else}
			<p
				class="text-muted-foreground text-sm"
				role={$pwaInstallState.failed ? 'status' : undefined}
			>
				{en
					? 'If your browser offers Install or Add to Home Screen in its menu, use that option. Not all browsers offer installation.'
					: 'ブラウザのメニューに「インストール」や「ホーム画面に追加」があれば、そこから追加できます。対応していないブラウザもあります。'}
			</p>
		{/if}
	</section>
{/if}
