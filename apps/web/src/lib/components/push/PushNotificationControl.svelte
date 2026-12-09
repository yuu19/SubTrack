<script lang="ts">
	import BellIcon from '@lucide/svelte/icons/bell';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import Button from '$lib/components/ui/button/button.svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import { m } from '$lib/paraglide/messages.js';
	import { UserConfigContext } from '$lib/states/userConfig.svelte';
	import { onMount, untrack } from 'svelte';
	import type { PushPreviewMode } from '@subtrack/domain/constant';
	import PwaInstallControl from './PwaInstallControl.svelte';
	import { getPushEnvironment, type PushEnvironment } from './pwa-environment';
	import {
		applicationServerKey,
		pushRegistration,
		readBrowserSubscription,
		withTimeout,
		readDeviceStatus,
		registerDevice,
		removeDevice,
		unsubscribeDevice,
		pushRequest,
		PushRequestError,
		waitForAccountReconciliation,
		type DeviceStatus
	} from './push-device';

	type BrowserPermission = 'default' | 'granted' | 'denied';

	let {
		userId,
		vapidPublicKey = '',
		guideHref,
		settingsHref = '',
		promptKey = 0,
		preview,
		variant = 'settings'
	}: {
		userId: string;
		vapidPublicKey?: string;
		guideHref: string;
		settingsHref?: string;
		promptKey?: number;
		preview?: { name: string; billing: string; reminder?: string };
		variant?: 'banner' | 'settings';
	} = $props();

	const userConfig = UserConfigContext.get();
	const snoozeKey = 'subtrack:push-opt-in-prompt-suppressed-until';
	const methodOn = $derived(userConfig.current.notificationMethod !== 'email');
	let env = $state<PushEnvironment>();
	let permission = $state<BrowserPermission>('default');
	let current = $state.raw<PushSubscription | null>(null);
	let server = $state.raw<DeviceStatus | null>(null);
	let checked = $state(false);
	let online = $state(true);
	let busy = $state(false);
	let checking = $state(false);
	let preferenceBusy = $state(false);
	let previewDraft = $state<PushPreviewMode>(untrack(() => userConfig.current.pushPreviewMode));
	let previewBusy = $state(false);
	let previewError = $state(false);
	let preferenceError = $state(false);
	let problem = $state<'worker' | 'device' | 'sync' | 'dismissed' | 'remove' | 'expired'>();
	let optInOpen = $state(false);
	let testState = $state<
		'idle' | 'sending' | 'accepted' | 'confirmed' | 'failed' | 'limited' | 'unavailable'
	>('idle');
	let testTokenAttempted = '';
	let lastCheckedAt = 0;
	let lastPrompt = 0;
	let testRequest = 0;
	let live = false;

	const configured = $derived(Boolean(vapidPublicKey) && env?.kind === 'ready');
	const deviceId = $derived(server?.currentDeviceId ?? null);
	const connected = $derived(deviceId !== null && permission === 'granted');
	const noDevices = $derived(server?.devices.length === 0);
	const label = $derived.by(() => {
		if (!checked || busy) return busy ? m.push_device_working() : m.push_device_checking();
		if (!online) return m.push_device_offline();
		if (env?.kind === 'apple-install') return m.push_device_install_required();
		if (env?.kind !== 'ready') return m.push_status_unavailable();
		if (!vapidPublicKey) return m.push_device_provider_unavailable();
		if (permission === 'denied') return m.push_status_blocked();
		if (problem === 'sync' || problem === 'remove') return m.push_device_sync_failed();
		if (connected) return methodOn ? m.push_device_synced() : m.push_device_paused();
		if (problem === 'expired') return m.push_device_expired();
		if (permission === 'granted') return m.push_device_allowed_not_registered();
		return m.push_status_not_requested();
	});

	function permissionNow() {
		return typeof Notification === 'undefined' ? 'default' : Notification.permission;
	}

	async function refresh(force = false, duringAction = false) {
		if (checking || (busy && !duringAction) || (!force && Date.now() - lastCheckedAt < 30000))
			return;
		lastCheckedAt = Date.now();
		checking = true;
		online = navigator.onLine;
		env = getPushEnvironment();
		permission = permissionNow();
		try {
			let subscription: PushSubscription | null = null;
			if (env.kind === 'ready') {
				try {
					await waitForAccountReconciliation(userId);
					const registration = await pushRegistration(true);
					subscription = await readBrowserSubscription(registration);
					if (problem === 'worker') problem = undefined;
				} catch {
					problem = 'worker';
				}
			}
			if (!live) return;
			current = subscription;
			if (subscription?.expirationTime != null && subscription.expirationTime <= Date.now())
				problem = 'expired';
			if (online) {
				try {
					server = await readDeviceStatus(userId, subscription);
					if (problem === 'sync') problem = undefined;
				} catch {
					server = null;
					problem = 'sync';
				}
			} else server = null;
		} finally {
			checking = false;
			checked = true;
		}
	}

	async function changeMethod(on: boolean) {
		if (preferenceBusy) return false;
		preferenceBusy = true;
		preferenceError = false;
		try {
			const saved = await userConfig.updateConfig(
				{ notificationMethod: on ? 'both' : 'email' },
				userId
			);
			preferenceError = !saved;
			return saved;
		} finally {
			preferenceBusy = false;
		}
	}

	async function savePreview() {
		if (previewBusy) return;
		previewBusy = true;
		previewError = !(await userConfig.updateConfig({ pushPreviewMode: previewDraft }, userId));
		previewBusy = false;
	}

	async function enable(fromOnboarding = false) {
		if (!configured || busy || checking || !online) return;
		busy = true;
		problem = undefined;
		try {
			// Invoke directly in the user's click, before any worker/network await.
			try {
				permission =
					permissionNow() === 'default' ? await Notification.requestPermission() : permissionNow();
			} catch {
				problem = 'device';
				return;
			}
			if (permission !== 'granted') {
				if (permission === 'default') problem = 'dismissed';
				else snooze();
				return;
			}
			let registration;
			try {
				await waitForAccountReconciliation(userId);
				registration = await pushRegistration(true);
				if (!registration?.pushManager) throw new Error('worker not ready');
			} catch {
				problem = 'worker';
				return;
			}
			const subscribe = () =>
				withTimeout(
					registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: applicationServerKey(vapidPublicKey)
					})
				);
			let device;
			try {
				device = await readBrowserSubscription(registration);
				if (device && device.expirationTime !== null && device.expirationTime <= Date.now()) {
					await unsubscribeDevice(device, registration);
					device = null;
				}
				device ??= await subscribe();
			} catch {
				problem = 'device';
				return;
			}
			current = device;
			try {
				await registerDevice(userId, device);
			} catch (error) {
				if (error instanceof PushRequestError && [409, 410].includes(error.status)) {
					// A previous account may own this browser endpoint. Never transfer
					// its row: revoke it locally, then ask for a new subscription.
					try {
						await unsubscribeDevice(device, registration);
						const fresh = await subscribe();
						if (fresh.endpoint === device.endpoint) throw new Error('endpoint did not rotate');
						current = fresh;
						await registerDevice(userId, fresh);
					} catch {
						server = null;
						problem = 'sync';
						return;
					}
				} else {
					server = null;
					problem = 'sync';
					return;
				}
			}
			await refresh(true, true);
			if (fromOnboarding && deviceId !== null) {
				// The onboarding button explicitly opts into both email and Push.
				if (await changeMethod(true)) optInOpen = false;
			}
		} finally {
			busy = false;
		}
	}

	async function disable(id?: number) {
		if (busy || checking || !online) return;
		busy = true;
		problem = undefined;
		try {
			if (id !== undefined && id !== deviceId) {
				await removeDevice(userId, { deviceId: id });
			} else if (current) {
				testRequest++;
				testState = 'idle';
				const local = current;
				// If this call fails, keep the local endpoint for a safe retry.
				await removeDevice(userId, { endpoint: local.endpoint });
				server = null;
				const registration = await pushRegistration();
				if (registration) await unsubscribeDevice(local, registration);
			}
			await refresh(true, true);
		} catch {
			await refresh(true, true);
			problem = 'remove';
		} finally {
			busy = false;
		}
	}

	async function sendTest() {
		if (!connected || testState === 'sending' || !online) return;
		const epoch = ++testRequest;
		testState = 'sending';
		try {
			const result = await pushRequest<{ expiresAt: string }>(`${base}/api/notifications/test`, {
				deviceId,
				expectedUserId: userId
			});
			if (testRequest === epoch) {
				testState = 'accepted';
				const remaining = Date.parse(result.expiresAt) - Date.now();
				setTimeout(
					() => {
						if (live && testRequest === epoch && testState === 'accepted') testState = 'failed';
					},
					Math.max(0, Math.min(600000, Number.isFinite(remaining) ? remaining : 600000))
				);
			}
		} catch (error) {
			if (testRequest !== epoch) return;
			const status = error instanceof PushRequestError ? error.status : 0;
			testState = status === 429 ? 'limited' : status === 503 ? 'unavailable' : 'failed';
			if (status === 410 || status === 404) {
				await refresh(true);
				problem = 'expired';
			}
		}
	}

	async function confirmFromTap(token: string) {
		if (!/^[a-f0-9-]{36}$/i.test(token) || token === testTokenAttempted || !navigator.onLine)
			return;
		testTokenAttempted = token;
		const epoch = ++testRequest;
		try {
			await pushRequest(`${base}/api/notifications/test/confirm`, { testId: token });
			if (testRequest !== epoch) return;
			testState = 'confirmed';
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Used once to remove the receipt fragment.
			const url = new URL(location.href);
			url.hash = 'notification-settings';
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- Retain the current localized path.
			replaceState(url, page.state);
		} catch {
			if (testRequest === epoch) testState = 'failed';
		}
	}

	function checkTap() {
		if (variant === 'settings' && location.hash.startsWith('#push-test='))
			void confirmFromTap(location.hash.slice('#push-test='.length));
	}

	function snooze() {
		try {
			localStorage.setItem(snoozeKey, String(Date.now() + 7 * 86400000));
		} catch {
			/* optional */
		}
	}

	function suppressed() {
		try {
			return Number(localStorage.getItem(snoozeKey)) > Date.now();
		} catch {
			return false;
		}
	}

	$effect(() => {
		if (variant !== 'banner' || !promptKey || promptKey === lastPrompt) return;
		lastPrompt = promptKey;
		untrack(async () => {
			if (suppressed() || userConfig.current.notificationPreferenceReviewed || methodOn) return;
			await refresh(true);
			if (
				live &&
				online &&
				permission !== 'denied' &&
				server?.devices.length === 0 &&
				(env?.kind === 'apple-install' || configured)
			)
				optInOpen = true;
		});
	});

	onMount(() => {
		live = true;
		if (variant !== 'settings')
			return () => {
				live = false;
			};
		const onVisible = () => {
			if (document.visibilityState === 'visible') {
				void refresh(permissionNow() !== permission);
				checkTap();
			}
		};
		const onNetwork = () => {
			online = navigator.onLine;
			testTokenAttempted = '';
			void refresh(true);
			checkTap();
		};
		const onHashChange = () => {
			checkTap();
		};
		void refresh(true);
		checkTap();
		document.addEventListener('visibilitychange', onVisible);
		window.addEventListener('focus', onVisible);
		window.addEventListener('online', onNetwork);
		window.addEventListener('offline', onNetwork);
		window.addEventListener('hashchange', onHashChange);
		return () => {
			live = false;
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener('focus', onVisible);
			window.removeEventListener('online', onNetwork);
			window.removeEventListener('offline', onNetwork);
			window.removeEventListener('hashchange', onHashChange);
		};
	});
</script>

{#snippet problemText()}
	{#if problem}
		<p class="text-destructive text-sm" role="alert">
			{problem === 'worker'
				? m.push_device_worker_failed()
				: problem === 'device'
					? m.push_device_subscribe_failed()
					: problem === 'dismissed'
						? m.push_device_permission_dismissed()
						: problem === 'remove'
							? m.push_device_remove_failed()
							: problem === 'expired'
								? m.push_device_expired()
								: m.push_device_sync_failed()}
		</p>
	{/if}
{/snippet}

{#if variant === 'settings'}
	<div class="divide-y text-sm">
		<div class="flex flex-wrap items-center justify-between gap-3 pb-4">
			<div class="space-y-1">
				<p class="font-medium">{m.settings_email_status_label()}</p>
				<p class="text-muted-foreground">{m.settings_email_status_description()}</p>
			</div>
			<span
				>{userConfig.current.notificationMethod === 'push'
					? m.push_device_off()
					: m.push_device_on()}</span
			>
		</div>
		<div class="space-y-3 py-4">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div class="space-y-1">
					<p class="font-medium">{m.push_device_account_title()}</p>
					<p class="text-muted-foreground">{m.push_device_account_description()}</p>
				</div>
				<Button
					variant="outline"
					class="min-h-11"
					aria-pressed={methodOn}
					disabled={preferenceBusy || !online}
					onclick={() => changeMethod(!methodOn)}
				>
					{preferenceBusy
						? m.push_device_working()
						: methodOn
							? m.push_device_account_turn_off()
							: m.push_device_account_turn_on()}
				</Button>
			</div>
			{#if preferenceError}<p role="alert" class="text-destructive">
					{m.push_device_preference_failed()}
				</p>{/if}
			{#if methodOn && noDevices}<p class="text-muted-foreground">{m.push_device_none()}</p>{/if}
		</div>
		<div class="space-y-3 py-4">
			<div class="space-y-1">
				<p class="font-medium">{m.push_device_this()}</p>
				<p role="status" class="text-muted-foreground">{label}</p>
			</div>
			{#if configured && online && permission !== 'denied'}
				<div class="flex flex-wrap gap-2">
					{#if connected}
						<Button class="min-h-11" disabled={busy || testState === 'sending'} onclick={sendTest}
							>{m.push_device_test_send()}</Button
						>
						<Button
							variant="outline"
							class="min-h-11"
							disabled={busy || checking}
							onclick={() => disable()}>{m.push_device_remove()}</Button
						>
					{:else}
						<Button class="min-h-11" disabled={busy || checking} onclick={() => enable()}>
							{problem ? m.push_device_retry() : m.subscription_push_enable()}
						</Button>
						{#if current && (problem === 'remove' || problem === 'sync')}
							<Button
								variant="outline"
								class="min-h-11"
								disabled={busy || checking}
								onclick={() => disable()}>{m.push_device_remove()}</Button
							>
						{/if}
					{/if}
				</div>
			{:else if online && (problem === 'sync' || permission === 'denied' || env?.kind === 'ready')}
				<Button variant="outline" class="min-h-11" disabled={checking} onclick={() => refresh(true)}
					>{m.push_device_recheck()}</Button
				>
			{/if}
			{@render problemText()}
			<PwaInstallControl variant="inline" />
			{#if testState !== 'idle'}
				<p role="status" class="text-muted-foreground">
					{testState === 'sending'
						? m.push_device_test_sending()
						: testState === 'accepted'
							? m.push_device_test_accepted()
							: testState === 'confirmed'
								? m.push_device_test_confirmed()
								: testState === 'limited'
									? m.push_device_test_limited()
									: testState === 'unavailable'
										? m.push_device_provider_unavailable()
										: m.push_device_test_failed()}
				</p>
				{#if testState === 'failed' && page.url.hash.startsWith('#push-test=')}
					<Button
						variant="outline"
						class="min-h-11"
						onclick={() => {
							testTokenAttempted = '';
							checkTap();
						}}>{m.push_device_retry()}</Button
					>
				{/if}
			{/if}
		</div>
		{#if server}
			<div class="space-y-2 py-4">
				<p class="font-medium">{m.push_device_registered()}</p>
				{#if noDevices}
					<p class="text-muted-foreground">{m.push_device_none()}</p>
				{:else}
					<ul class="divide-y">
						{#each server.devices as item (item.id)}
							<li class="flex flex-wrap items-center justify-between gap-2 py-2">
								<span
									>{item.id === deviceId
										? m.push_device_this()
										: item.platform === 'apple'
											? m.push_device_other_apple()
											: item.platform === 'android'
												? m.push_device_other_android()
												: m.push_device_other()}
									<span class="text-muted-foreground">
										· {new Intl.DateTimeFormat(userConfig.current.locale, {
											dateStyle: 'medium',
											timeZone: userConfig.current.timeZone
										}).format(new Date(item.registeredAt))}
									</span>
								</span>
								{#if item.id !== deviceId || !connected}
									<Button
										variant="outline"
										class="min-h-11"
										disabled={busy || checking || !online}
										aria-label={m.push_device_remove_other({ id: item.id })}
										onclick={() => disable(item.id)}>{m.push_device_remove()}</Button
									>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}
		<div class="space-y-2 py-4">
			<label class="font-medium" for="push-preview-mode">{m.push_device_preview_title()}</label>
			<p class="text-muted-foreground" id="push-preview-hint">{m.push_device_preview_hint()}</p>
			<div class="flex flex-wrap items-center gap-2">
				<select
					id="push-preview-mode"
					aria-describedby="push-preview-hint"
					bind:value={previewDraft}
					disabled={previewBusy}
					class="bg-background border-input focus-visible:ring-ring min-h-11 max-w-full rounded-md border px-3 text-sm focus-visible:ring-2"
				>
					<option value="summary">{m.push_device_preview_summary()}</option>
					<option value="detailed">{m.push_device_preview_detailed()}</option>
					<option value="private">{m.push_device_preview_private()}</option>
				</select>
				{#if previewDraft !== userConfig.current.pushPreviewMode || previewError}
					<Button
						variant="outline"
						class="min-h-11"
						disabled={previewBusy || !online}
						onclick={savePreview}
					>
						{previewBusy ? m.push_device_working() : m.push_device_preview_save()}
					</Button>
				{/if}
			</div>
			{#if previewError}<p role="alert" class="text-destructive">
					{m.push_device_preference_failed()}
				</p>{/if}
		</div>

		<details class="space-y-2 pt-4">
			<summary class="min-h-11 cursor-pointer py-2 font-medium"
				>{m.push_device_troubleshooting()}</summary
			>
			<p class="text-muted-foreground">
				{env?.isAppleMobile
					? m.push_device_fix_apple()
					: env?.platform === 'android'
						? m.push_device_fix_android()
						: m.push_device_fix_desktop()}
			</p>
			<p class="text-muted-foreground">{m.push_device_fix_common()}</p>
			<Button href={guideHref} variant="link" class="min-h-11 px-0 underline">
				{m.subscription_push_details_link()}
			</Button>
		</details>
	</div>
{:else}
	<Dialog.Root
		bind:open={optInOpen}
		onOpenChange={(open) => {
			if (!open) snooze();
		}}
	>
		<Dialog.Content class="max-w-md">
			<Dialog.Header>
				<BellIcon class="text-primary size-6" aria-hidden="true" />
				<Dialog.Title>{m.subscription_push_opt_in_title()}</Dialog.Title>
				<Dialog.Description>{m.subscription_push_opt_in_description()}</Dialog.Description>
			</Dialog.Header>
			{#if preview}
				<div class="border-primary border-l-2 pl-3 text-sm">
					<p class="font-medium">{preview.name}</p>
					<p>{m.push_device_preview_billing({ date: preview.billing })}</p>
					{#if preview.reminder}<p class="text-muted-foreground">
							{m.push_device_preview_reminder({ date: preview.reminder })}
						</p>{/if}
				</div>
			{/if}
			{#if env?.kind === 'apple-install'}<PwaInstallControl variant="inline" />{/if}
			<div class="flex flex-wrap gap-2">
				{#if configured && permission !== 'denied'}
					<Button class="min-h-11" disabled={busy || preferenceBusy} onclick={() => enable(true)}
						>{m.push_device_optin_both()}</Button
					>
				{:else}
					<Button class="min-h-11" href={settingsHref}>{m.settings_notifications_title()}</Button>
				{/if}
				<Button
					variant="outline"
					class="min-h-11"
					disabled={preferenceBusy || busy}
					onclick={async () => {
						if (await changeMethod(false)) {
							snooze();
							optInOpen = false;
						}
					}}
				>
					{m.subscription_push_email_only()}
				</Button>
				<Button
					variant="ghost"
					class="min-h-11"
					onclick={() => {
						snooze();
						optInOpen = false;
					}}>{m.subscription_push_later()}</Button
				>
			</div>
			{#if preferenceError}<p role="alert" class="text-destructive">
					{m.push_device_preference_failed()}
				</p>{/if}
			{#if permission === 'denied'}<p role="status">{m.push_status_blocked()}</p>{/if}
			{@render problemText()}
		</Dialog.Content>
	</Dialog.Root>
{/if}
