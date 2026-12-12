<script lang="ts">
	import { onMount } from 'svelte';
	import { mcpConnectionSchema } from '@subtrack/schemas/mcp-connection';
	import type { z } from 'zod';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';

	let { locale, standalone = false }: { locale: string; standalone?: boolean } = $props();
	const ja = $derived(locale === 'ja');
	type Connection = z.infer<typeof mcpConnectionSchema>;
	let connection = $state<Connection | null>(null);
	let unavailable = $state(false);
	let loginRequired = $state(false);
	let pending = $state(false);
	let loading = $state(false);
	let statusVersion = 0;
	let confirming = $state(false);
	let removed = $state(false);
	let failure = $state<'load' | 'disconnect' | 'login' | null>(null);

	const permissions = $derived({
		'mcp:profile': ja ? '連携先のアカウント情報を確認' : 'Confirm the connected account',
		'mcp:preview': ja
			? '契約候補を検証し、登録済み契約と照合'
			: 'Validate candidates and check for matches',
		'mcp:create': ja
			? 'SubTrackで承認した契約候補だけを登録'
			: 'Save only candidates approved in SubTrack'
	});

	async function refresh() {
		if (loading || pending) return;
		loading = true;
		const version = statusVersion;
		try {
			const response = await fetch('/api/mcp/connection', {
				cache: 'no-store',
				redirect: 'error',
				signal: AbortSignal.timeout(10000)
			});
			if (version !== statusVersion) return;
			unavailable = response.status === 404;
			loginRequired = response.status === 401;
			if (unavailable || loginRequired) connection = null;
			else {
				if (!response.ok) throw new Error();
				const next = mcpConnectionSchema.parse(await response.json());
				if (version !== statusVersion) return;
				connection = next;
			}
			if (failure === 'load') failure = null;
		} catch {
			if (version === statusVersion && (!failure || failure === 'load')) failure = 'load';
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		void refresh();
		const timer = window.setInterval(() => {
			if (!document.hidden && connection?.status === 'connected') void refresh();
		}, 60_000);
		return () => window.clearInterval(timer);
	});

	async function disconnect() {
		if (pending) return;
		statusVersion++;
		pending = true;
		failure = null;
		try {
			const response = await fetch('/api/mcp/disconnect', {
				method: 'POST',
				redirect: 'error',
				signal: AbortSignal.timeout(10000)
			});
			if (response.status === 401) {
				loginRequired = true;
				connection = null;
				confirming = false;
				return;
			}
			if (response.status !== 204) throw new Error();
			connection = { status: 'disconnected' };
			removed = true;
			confirming = false;
		} catch {
			failure = 'disconnect';
		} finally {
			pending = false;
		}
	}

	async function signIn() {
		if (pending) return;
		pending = true;
		failure = null;
		try {
			const response = await fetch('/api/auth/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				redirect: 'error',
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/mcp-connect/settings',
					errorCallbackURL: '/mcp-connect/reconnect'
				})
			});
			if (!response.ok) throw new Error();
			const result = (await response.json()) as { url?: unknown };
			if (typeof result.url !== 'string') throw new Error();
			const url = new URL(result.url);
			if (url.origin !== 'https://accounts.google.com') throw new Error();
			window.location.assign(url.href);
		} catch {
			failure = 'login';
		} finally {
			pending = false;
		}
	}
</script>

<svelte:window onfocus={() => !unavailable && void refresh()} />

{#if (standalone && !unavailable) || connection || failure || loginRequired}
	<section
		id="chatgpt-connection"
		class="space-y-3 text-sm"
		aria-labelledby="chatgpt-connection-title"
	>
		<h2 id="chatgpt-connection-title" class="text-base font-semibold">
			{ja ? 'ChatGPT連携' : 'ChatGPT connection'}
		</h2>
		<p role="status">
			{#if loginRequired}
				{ja
					? '連携を確認するには、SubTrackにログインしてください。'
					: 'Sign in to SubTrack to check your connection.'}
			{:else if failure === 'load' && connection}
				{ja ? '最新の状態は未確認です' : 'Current status is unconfirmed'}
			{:else if connection?.status === 'connected'}
				{ja ? '連携中' : 'Connected'}
			{:else if connection?.status === 'reconnect_required'}
				{ja ? '再接続が必要です' : 'Reconnect required'}
			{:else if connection?.status === 'disconnected'}
				{removed
					? ja
						? '連携を解除しました。'
						: 'ChatGPT was disconnected.'
					: ja
						? '未連携'
						: 'Not connected'}
			{:else if loading}
				{ja ? '連携状態を確認中…' : 'Checking connection…'}
			{/if}
		</p>
		{#if loginRequired && standalone}
			<Button disabled={pending} onclick={signIn}>
				{ja ? 'Googleでログイン' : 'Sign in with Google'}
			</Button>
		{/if}
		{#if connection && connection.status !== 'disconnected'}
			{#if connection.permissions.length}
				<div>
					<p class="font-medium">{ja ? '許可済みの操作' : 'Allowed actions'}</p>
					<ul class="mt-1 list-disc space-y-1 ps-5">
						{#each connection.permissions as permission (permission)}
							<li>{permissions[permission]}</li>
						{/each}
					</ul>
				</div>
			{/if}
			<Dialog.Root bind:open={confirming}>
				<Dialog.Trigger
					disabled={pending}
					class="text-destructive min-h-10 underline underline-offset-4"
				>
					{ja ? '連携を解除' : 'Disconnect'}
				</Dialog.Trigger>
				<Dialog.Content showCloseButton={false}>
					<Dialog.Header>
						<Dialog.Title>{ja ? 'ChatGPT連携を解除しますか？' : 'Disconnect ChatGPT?'}</Dialog.Title
						>
						<Dialog.Description>
							{ja
								? 'ChatGPTからのアクセスが止まり、承認済みでも未登録の候補は登録できなくなります。登録済みの契約は残ります。'
								: 'ChatGPT will lose access, and approved candidates that have not been saved will no longer be importable. Saved subscriptions will remain.'}
						</Dialog.Description>
					</Dialog.Header>
					{#if failure === 'disconnect'}
						<p role="alert">
							{ja
								? '解除の結果を確認できませんでした。もう一度お試しください。'
								: 'Could not confirm disconnection. Try again.'}
						</p>
					{/if}
					<Dialog.Footer>
						<Button variant="outline" disabled={pending} onclick={() => (confirming = false)}>
							{ja ? 'キャンセル' : 'Cancel'}
						</Button>
						<Button variant="destructive" disabled={pending} onclick={disconnect}>
							{pending ? (ja ? '解除中…' : 'Disconnecting…') : ja ? '連携を解除' : 'Disconnect'}
						</Button>
					</Dialog.Footer>
				</Dialog.Content>
			</Dialog.Root>
		{/if}
		{#if connection?.status === 'reconnect_required' || connection?.status === 'disconnected'}
			<p class="text-muted-foreground">
				{ja
					? '連携するには、ChatGPT側のSubTrackアプリから接続し直してください。'
					: 'To connect, open the SubTrack app in ChatGPT and start a new connection.'}
			</p>
		{/if}
		{#if failure && (failure !== 'disconnect' || !confirming)}
			<p role="alert">
				{failure === 'login'
					? ja
						? 'Googleでログインできませんでした。もう一度ログインするか、ChatGPTから接続し直してください。'
						: 'Google sign-in failed. Try again or restart the connection in ChatGPT.'
					: failure === 'disconnect'
						? ja
							? '解除の結果を確認できませんでした。'
							: 'Could not confirm disconnection.'
						: ja
							? '連携状態を確認できませんでした。'
							: 'Could not check the connection.'}
			</p>
			{#if failure === 'load' || failure === 'disconnect'}
				<Button
					variant="outline"
					disabled={loading || pending}
					onclick={() => {
						failure = null;
						void refresh();
					}}
				>
					{ja ? '状態を再確認' : 'Check status again'}
				</Button>
			{/if}
		{/if}
	</section>
{/if}
