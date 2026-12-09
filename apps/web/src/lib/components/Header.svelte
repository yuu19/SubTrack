<script lang="ts">
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Avatar from '$lib/components/ui/avatar';
	import { ChevronDown } from 'lucide-svelte';
	import { cn } from '$lib/utils';
	import { DeviceCleanupError, signOutWithDeviceCleanup } from '$lib/client/sign-out';
	import { toast } from 'svelte-sonner';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { base, resolve } from '$app/paths';
	import { landingHref } from '$lib/content/landing-links';
	import LanguageSwitcher from '$lib/components/LanguageSwitcher.svelte';
	import { localizeInternalHref } from '@subtrack/domain/locale-routing';
	import { m } from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime';
	import { resolveLocale } from '$lib/locale';

	const { isPublicLanding = false } = $props<{ isPublicLanding?: boolean }>();

	function getUserInitial(name: string) {
		return name
			.split(' ')
			.map((n) => n[0])
			.join('');
	}
	const landingNavCopy = {
		ja: [
			{ title: '機能', href: '#features' },
			{ title: 'デモ', href: '/demo' },
			{ title: '料金', href: '#pricing' },
			{ title: 'FAQ', href: '#faq' }
		],
		en: [
			{ title: 'Features', href: '#features' },
			{ title: 'Demo', href: '/demo' },
			{ title: 'Pricing', href: '#pricing' },
			{ title: 'FAQ', href: '#faq' }
		]
	} as const;

	const pathname = $derived(page.url.pathname);
	const currentLocale = $derived(resolveLocale(getLocale()));
	const localizedHref = (href: string) => localizeInternalHref(href, currentLocale);
	const mainNavItems = $derived([
		{
			title: () => m.mobile_nav_subscriptions(),
			href: localizedHref(resolve('/subscriptions'))
		},
		{
			title: () => m.mobile_nav_calendar(),
			href: localizedHref(resolve('/calendar'))
		},
		{
			title: () => m.mobile_nav_analysis(),
			href: localizedHref(resolve('/analysis'))
		}
	]);
	const accountPages = $derived([
		{
			title: () => m.nav_settings(),
			href: localizedHref(resolve('/me/settings'))
		}
	]);
	const logoHref = $derived(
		page.data.user
			? localizedHref(resolve('/subscriptions'))
			: isPublicLanding
				? landingHref('/', currentLocale, base, page.url)
				: localizedHref(resolve('/'))
	);
	const adminHref = $derived(localizedHref(resolve('/admin')));
	const landingNavItems = $derived(
		landingNavCopy[currentLocale].map((item) => ({
			title: item.title,
			href:
				item.href === '/demo' ? landingHref(item.href, currentLocale, base, page.url) : item.href
		}))
	);
	const isActive = (href: string) => {
		return pathname === href || pathname.startsWith(`${href}/`);
	};
</script>

{#if isPublicLanding}
	<a
		href="#landing-main"
		class="focus:bg-background focus:text-foreground sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:px-4 focus:py-3 focus:outline-2 focus:outline-offset-2"
		>{currentLocale === 'ja' ? '本文へ移動' : 'Skip to content'}</a
	>
{/if}
<header
	class={cn(
		'bg-background sticky top-0 left-0 z-50 flex items-center gap-4 border px-3 py-3 md:px-10'
	)}
>
	<a href={logoHref} class="text-2xl capitalize">
		<span class="text-primary font-bold">SubTrack</span>
	</a>

	{#if page.data.user}
		<nav class="hidden items-center gap-1 md:flex" aria-label="Primary">
			{#each mainNavItems as item (item.href)}
				{@const active = isActive(item.href)}
				<a
					href={item.href}
					class={cn(
						'text-muted-foreground hover:bg-muted hover:text-foreground rounded-md px-3 py-2 text-sm font-medium transition-colors',
						active && 'bg-muted text-foreground'
					)}
					aria-current={active ? 'page' : undefined}
				>
					{item.title()}
				</a>
			{/each}
		</nav>
	{/if}

	<div class="ml-auto flex items-center gap-2 md:gap-6">
		{#if page.data.user}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					class="border-border bg-muted flex items-center gap-3 rounded-3xl border p-1"
				>
					<Avatar.Root class="ring-primary ring">
						<Avatar.Image alt="profile picture" />
						<Avatar.Fallback class="capitalize">
							{getUserInitial(page.data.user.name)}
						</Avatar.Fallback>
					</Avatar.Root>

					<ChevronDown />
				</DropdownMenu.Trigger>
				<DropdownMenu.Content class="w-56">
					<DropdownMenu.Label>{m.nav_my_account()}</DropdownMenu.Label>
					<DropdownMenu.Separator />
					<DropdownMenu.Group>
						{#each accountPages as { title, href } (href)}
							<DropdownMenu.Item>
								{#snippet child({ props })}
									<a {href} {...props}>{title()}</a>
								{/snippet}
							</DropdownMenu.Item>
						{/each}
						{#if page.data.user.role === 'admin'}
							<DropdownMenu.Item>
								{#snippet child({ props })}
									<a href={adminHref} {...props}>{m.nav_admin_dashboard()}</a>
								{/snippet}
							</DropdownMenu.Item>
						{/if}
					</DropdownMenu.Group>
					<DropdownMenu.Separator />

					<DropdownMenu.Item
						onclick={async () => {
							try {
								await signOutWithDeviceCleanup(page.data.user?.id);
								await invalidateAll();
							} catch (error) {
								toast.error(
									error instanceof DeviceCleanupError
										? m.push_device_logout_cleanup_failed()
										: m.push_device_logout_failed()
								);
							}
						}}>{m.action_logout()}</DropdownMenu.Item
					>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{:else if isPublicLanding}
			<nav
				class="flex items-center gap-1"
				aria-label={currentLocale === 'ja' ? 'ページ内の案内' : 'Landing page'}
			>
				{#each landingNavItems as item (item.href)}
					<a
						href={item.href}
						class={cn(
							'text-foreground hover:bg-muted min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2',
							item.href === '#pricing' ? 'inline-flex' : 'hidden md:inline-flex'
						)}
					>
						{item.title}
					</a>
				{/each}
			</nav>
		{:else}
			<div class="flex items-center"></div>
		{/if}
		<LanguageSwitcher />
	</div>
</header>
<!-- 
-->
