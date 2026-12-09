<script lang="ts">
	import { resolve as resolvePath } from '$app/paths';
	import { page } from '$app/state';
	import { resolveLocale } from '$lib/locale';
	import { getLocalizedSeoLinks, localizeInternalHref } from '@subtrack/domain/locale-routing';
	import { getLocale } from '$lib/paraglide/runtime';
	import Button from '$lib/components/ui/button/button.svelte';
	import PwaInstallControl from '$lib/components/push/PwaInstallControl.svelte';

	type FAQItem = {
		question: string;
		answer: string;
	};

	type DeviceGuide = {
		name: string;
		image: string;
		category: string;
		categoryLabel: string;
		title: string;
		steps: string[];
		note: string;
	};

	type PushCopy = {
		head: {
			title: string;
			description: string;
		};
		hero: {
			eyebrow: string;
			title: string;
			description: string;
			openSettings: string;
			login: string;
		};
		setup: {
			title: string;
			steps: Array<{ title: string; description: string }>;
		};
		devices: {
			title: string;
			description: string;
		};
		faqTitle: string;
		troubleshootingTitle: string;
		troubleshootingItems: string[];
		faqItems: FAQItem[];
		deviceGuides: DeviceGuide[];
		dataNote: string;
	};

	const pushCopy: Record<'ja' | 'en', PushCopy> = {
		ja: {
			head: {
				title: 'Push通知について | SubTrack',
				description:
					'SubTrackのPush通知の使い方、設定手順、よくある質問、通知が届かない場合の対処方法をまとめています。'
			},
			hero: {
				eyebrow: 'SubTrack Push Guide',
				title: '支払い日前に、通知で確認しやすく。',
				description:
					'SubTrackのPush通知を有効にすると、登録した支払い日と通知設定に基づいてリマインドを受け取れます。通知は見直しを補助する機能であり、到達や到達時刻を保証するものではありません。',
				openSettings: '通知設定を開く',
				login: 'ログインして設定する'
			},
			setup: {
				title: '設定手順',
				steps: [
					{
						title: '通知設定を開く',
						description:
							'設定の「通知設定」で、アカウント全体のプッシュ通知をオンにし、この端末を登録します。'
					},
					{
						title: 'ブラウザ通知を許可する',
						description: '通知許可ダイアログが表示されたら「許可」を選択してください。'
					},
					{
						title: 'テスト通知で受信を確認する',
						description:
							'テスト通知を送り、届いた通知をタップします。「送信受理」は配信サービスが受け付けた状態、「受信確認済み」は実際に通知をタップした状態です。'
					}
				]
			},
			devices: {
				title: 'デバイス別の設定例と手順',
				description:
					'画像は操作の参考例です。現在の画面や通知許可の表示は、アプリ・ブラウザ・OSのバージョンなどによって異なります。'
			},
			faqTitle: 'よくある質問',
			troubleshootingTitle: '通知が届かないときのチェック',
			troubleshootingItems: [
				'アカウント全体のプッシュ通知がオンで、「この端末」が登録済みか',
				'ブラウザのサイト設定で、SubTrackの通知許可が「許可」になっているか',
				'OSの通知設定や集中モードで、SubTrackまたはブラウザの通知が制限されていないか',
				'iPhone / iPadでは、SubTrackをホーム画面に追加し、ホーム画面のアイコンから開いているか',
				'省電力モードやバックグラウンド制限で通知が抑制されていないか',
				'ネットワーク接続が不安定でないか'
			],
			faqItems: [
				{
					question: 'Push通知は無料で使えますか？',
					answer:
						'はい。SubTrackのPush通知機能自体は無料で利用できます。ただし、ログイン、対応ブラウザ、Service Worker、ブラウザまたは端末の通知許可が必要です。iPhone / iPadではホーム画面に追加したWebアプリとして開く必要があります。'
				},
				{
					question: '通知はいつでも解除できますか？',
					answer:
						'この端末だけ解除するか、アカウント全体のプッシュ通知をオフにできます。端末の登録解除で、他の端末やアカウント全体の設定は変わりません。'
				},
				{
					question: 'どこで通知設定を変更できますか？',
					answer:
						'設定の「通知設定」で、アカウント全体のプッシュ通知、この端末の登録、通知日・時刻を個別に変更できます。'
				},
				{
					question: '通知が届かないときは？',
					answer:
						'ブラウザの通知許可、OS側の通知設定、バックグラウンド制限、ネットワーク接続を順に確認してください。'
				}
			],
			deviceGuides: [
				{
					name: 'PC',
					image: '/images/push-guide/pc-notification-toggle-ja.webp',
					category: 'desktop',
					categoryLabel: 'デスクトップブラウザ向け',
					title: 'PCで設定する',
					steps: [
						'通知設定を開き、アカウント全体をオンにして、この端末を登録します。',
						'ブラウザの通知許可ダイアログで「許可」を選択します。',
						'テスト通知を送り、届いた通知をクリックします。'
					],
					note: '対応ブラウザならインストールは不要です。通知がブロックされている場合は、ブラウザのサイト設定を確認してください。'
				},
				{
					name: 'Android',
					image: '/images/push-guide/android-notification-toggle-ja.webp',
					category: 'mobile',
					categoryLabel: 'モバイルブラウザ向け',
					title: 'Androidで設定する',
					steps: [
						'対応ブラウザで通知設定を開き、アカウント全体をオンにして、この端末を登録します。',
						'ブラウザ側の通知許可ダイアログで「許可」を選択します。',
						'端末設定でブラウザ通知が無効になっていないか確認します。'
					],
					note: 'インストールは任意です。省電力モードやバックグラウンド制限で通知が遅れる場合があります。'
				},
				{
					name: 'iPhone / iPad',
					image: '/images/push-guide/iphone-notification-toggle-ja.webp',
					category: 'mobile',
					categoryLabel: 'ホーム画面Webアプリ向け',
					title: 'iPhone / iPadで設定する',
					steps: [
						'ブラウザの共有メニューから「ホーム画面に追加」を選び、SubTrackのアイコンから開きます。',
						'通知設定を開き、アカウント全体をオンにして、この端末を登録します。',
						'通知許可ダイアログが表示されたら「許可」を選択し、iOS / iPadOSの通知設定でSubTrackの通知が許可されていることを確認します。'
					],
					note: 'iOS / iPadOS 16.4以降のHome Screen Web Appが対象です。利用可否や表示内容は、OSバージョン、ブラウザ、通知設定によって異なる場合があります。'
				}
			],
			dataNote:
				'SubTrackは、通知設定に基づいてリマインドを届けるために、Push通知の購読情報と通知関連の設定情報を利用します。'
		},
		en: {
			head: {
				title: 'Push Notifications | SubTrack',
				description:
					'Learn how to enable SubTrack push notifications, follow setup steps, review common questions, and troubleshoot delivery issues.'
			},
			hero: {
				eyebrow: 'SubTrack Push Guide',
				title: 'Get reminders before billing dates.',
				description:
					'When push notifications are enabled, SubTrack sends reminders based on the billing dates and reminder settings you register. Notifications are a supporting feature and delivery or delivery timing is not guaranteed.',
				openSettings: 'Open notification settings',
				login: 'Log in to configure'
			},
			setup: {
				title: 'Setup steps',
				steps: [
					{
						title: 'Open notification settings',
						description:
							'In Settings, turn on push notifications for your account, then register this device.'
					},
					{
						title: 'Allow browser notifications',
						description: 'When the browser permission dialog appears, choose Allow.'
					},
					{
						title: 'Confirm with a test notification',
						description:
							'Send a test and tap the notification when it arrives. Accepted means the push service took the request. Confirmed means the notification was tapped.'
					}
				]
			},
			devices: {
				title: 'Setup examples and instructions by device',
				description:
					'These screenshots are examples. Current controls and permission prompts can differ by app, browser, and OS version.'
			},
			faqTitle: 'Frequently asked questions',
			troubleshootingTitle: 'When notifications are not arriving',
			troubleshootingItems: [
				'Check that account-wide push is on and this device is registered',
				'Check that the browser site setting for SubTrack notifications is set to Allow',
				'Check that browser notifications are not disabled in your OS settings on iPhone, Android, or desktop',
				'On iPhone or iPad, check that SubTrack was added to the Home Screen and opened from the Home Screen icon',
				'Check whether battery saver or background restrictions are delaying notifications',
				'Check whether your network connection is unstable'
			],
			faqItems: [
				{
					question: 'Are push notifications free to use?',
					answer:
						'Yes. The SubTrack push notification feature itself is free to use. You still need to be logged in, use a supported browser, have Service Worker support, and allow notifications in your browser or device settings. On iPhone and iPad, SubTrack must be opened as a Home Screen web app.'
				},
				{
					question: 'Can I disable notifications later?',
					answer:
						'Yes. Remove this device or turn off push for the whole account. Removing one device does not change the account setting or other devices.'
				},
				{
					question: 'Where can I change notification settings?',
					answer:
						'In Settings, you can change account-wide push, the registration of this device, and reminder dates and times independently.'
				},
				{
					question: 'What should I check if notifications do not arrive?',
					answer:
						'Review browser permission, OS notification settings, background restrictions, and your network connection in that order.'
				}
			],
			deviceGuides: [
				{
					name: 'Desktop',
					image: '/images/push-guide/pc-notification-toggle-en.webp',
					category: 'desktop',
					categoryLabel: 'Desktop browser',
					title: 'Set up on desktop',
					steps: [
						'Open notification settings, turn on push for your account, and register this device.',
						'Choose Allow in the browser permission dialog.',
						'Send a test notification and click it when it arrives.'
					],
					note: 'Installation is optional in supported browsers. Check site permissions if notifications are blocked.'
				},
				{
					name: 'Android',
					image: '/images/push-guide/android-notification-toggle-en.webp',
					category: 'mobile',
					categoryLabel: 'Mobile browser',
					title: 'Set up on Android',
					steps: [
						'Open notification settings in a supported browser, turn on push for your account, and register this device.',
						'Choose Allow in the browser permission dialog.',
						'Confirm that browser notifications are not disabled in your Android settings.'
					],
					note: 'Installation is optional. Battery saver or background restrictions may delay notifications.'
				},
				{
					name: 'iPhone / iPad',
					image: '/images/push-guide/iphone-notification-toggle-en.webp',
					category: 'mobile',
					categoryLabel: 'Home Screen web app',
					title: 'Set up on iPhone / iPad',
					steps: [
						"From your browser's Share menu, choose Add to Home Screen and open SubTrack from its new icon.",
						'Open notification settings, turn on push for your account, and register this device.',
						'When the permission dialog appears, choose Allow, then confirm that notifications are allowed for SubTrack in iOS or iPadOS settings.'
					],
					note: 'Web Push on iPhone and iPad requires an iOS or iPadOS 16.4 or later Home Screen web app. Availability and dialogs can vary by OS version, browser, and notification settings.'
				}
			],
			dataNote:
				'SubTrack uses push subscription information and notification settings only to deliver reminders according to your settings.'
		}
	};

	const locale = $derived(resolveLocale(getLocale()));
	const copy = $derived(pushCopy[locale]);
	const seoLinks = $derived(getLocalizedSeoLinks('/push', locale));
	const settingsHref = $derived(
		localizeInternalHref(resolvePath('/me/settings'), locale) + '#notification-settings'
	);
	const homeHref = $derived(localizeInternalHref(resolvePath('/'), locale));
	const desktopGuide = $derived(copy.deviceGuides[0]);
	const mobileGuides = $derived(copy.deviceGuides.slice(1));
	const mobileBadgeLabel = $derived(locale === 'en' ? 'Mobile' : 'スマホ');
	const desktopBadgeLabel = $derived(locale === 'en' ? 'Desktop' : 'PC');
	const mobileScreenshotWidth = (guide: DeviceGuide) => (guide.name === 'Android' ? 756 : 836);
	const screenshotAlt = (deviceName: string) =>
		locale === 'en'
			? `SubTrack push notification control in the ${deviceName} layout`
			: `${deviceName}向け表示のSubTrack内Push通知ボタン`;
</script>

<svelte:head>
	<title>{copy.head.title}</title>
	<meta name="description" content={copy.head.description} />
	<link rel="canonical" href={seoLinks.canonical} />
	{#each seoLinks.alternates as alternate (alternate.hreflang)}
		<link rel="alternate" hreflang={alternate.hreflang} href={alternate.href} />
	{/each}
</svelte:head>

<main class="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-10 md:py-12">
	<section
		class="from-primary/10 via-background rounded-2xl border bg-gradient-to-br to-cyan-500/10 p-6 md:p-8"
	>
		<p class="text-muted-foreground text-xs tracking-[0.2em] uppercase">{copy.hero.eyebrow}</p>
		<h1 class="mt-3 text-3xl leading-tight font-bold md:text-4xl">
			{copy.hero.title}
		</h1>
		<p class="text-muted-foreground mt-3 max-w-3xl text-sm leading-7 md:text-base">
			{copy.hero.description}
		</p>
		<div class="mt-5 flex flex-wrap gap-3">
			{#if page.data.user}
				<Button href={settingsHref}>{copy.hero.openSettings}</Button>
			{:else}
				<Button href={homeHref} variant="secondary">{copy.hero.login}</Button>
			{/if}
		</div>
	</section>

	<PwaInstallControl />

	<section class="space-y-4">
		<h2 class="text-xl font-semibold md:text-2xl">{copy.setup.title}</h2>
		<div class="grid gap-4 md:grid-cols-3">
			{#each copy.setup.steps as step, index (step.title)}
				<article class="bg-card rounded-xl border p-5">
					<p class="text-primary text-xs font-semibold">STEP {index + 1}</p>
					<h3 class="mt-2 text-base font-semibold">{step.title}</h3>
					<p class="text-muted-foreground mt-2 text-sm leading-6">
						{step.description}
					</p>
				</article>
			{/each}
		</div>
	</section>

	<section class="space-y-4">
		<h2 class="text-xl font-semibold md:text-2xl">{copy.devices.title}</h2>
		<p class="text-muted-foreground text-sm leading-7">
			{copy.devices.description}
		</p>
		<div class="space-y-4">
			<article class="bg-card rounded-2xl border p-4 sm:p-5">
				<div class="flex flex-col gap-4">
					<div class="space-y-3">
						<div class="flex flex-wrap items-center gap-2">
							<span
								class="bg-primary/10 text-primary rounded-full px-2.5 py-1 text-[11px] font-semibold"
							>
								{desktopBadgeLabel}
							</span>
							<span class="text-muted-foreground text-xs">{desktopGuide.categoryLabel}</span>
						</div>
						<h3 class="text-lg font-semibold">{desktopGuide.title}</h3>
						<ol class="text-foreground/90 list-decimal space-y-1.5 pl-5 text-sm leading-7">
							{#each desktopGuide.steps as step (step)}
								<li>{step}</li>
							{/each}
						</ol>
						<p class="text-muted-foreground text-xs leading-6">{desktopGuide.note}</p>
					</div>

					<div
						class="bg-muted/20 w-full max-w-[840px] overflow-hidden rounded-xl border p-2 sm:p-3"
					>
						<div class="bg-background overflow-hidden rounded-lg border shadow-sm">
							<img
								src={desktopGuide.image}
								alt={screenshotAlt(desktopGuide.name)}
								width="1656"
								height="214"
								loading="lazy"
								class="block h-auto w-full"
							/>
						</div>
					</div>
				</div>
			</article>

			<div class="grid gap-4 md:grid-cols-2">
				{#each mobileGuides as guide (guide.name)}
					<article class="bg-card rounded-2xl border p-4 sm:p-5">
						<div class="flex flex-wrap items-center gap-2">
							<span
								class="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700"
							>
								{mobileBadgeLabel}
							</span>
							<span class="text-muted-foreground text-xs">{guide.categoryLabel}</span>
						</div>
						<h3 class="mt-3 text-base font-semibold">{guide.title}</h3>
						<div class="bg-muted/20 mt-4 rounded-xl border p-3">
							<div
								class="bg-background mx-auto w-full max-w-[360px] overflow-hidden rounded-lg border shadow-sm"
							>
								<div class="bg-background">
									<img
										src={guide.image}
										alt={screenshotAlt(guide.name)}
										width={mobileScreenshotWidth(guide)}
										height="438"
										loading="lazy"
										class="block h-auto w-full"
									/>
								</div>
							</div>
						</div>
						<ol class="text-foreground/90 mt-4 list-decimal space-y-1.5 pl-5 text-sm leading-7">
							{#each guide.steps as step (step)}
								<li>{step}</li>
							{/each}
						</ol>
						<p class="text-muted-foreground mt-2 text-xs leading-6">{guide.note}</p>
					</article>
				{/each}
			</div>
		</div>
	</section>

	<section class="space-y-4">
		<h2 class="text-xl font-semibold md:text-2xl">{copy.faqTitle}</h2>
		<div class="space-y-3">
			{#each copy.faqItems as item (item.question)}
				<article class="bg-card rounded-xl border p-5">
					<h3 class="text-base font-semibold">{item.question}</h3>
					<p class="text-muted-foreground mt-2 text-sm leading-7">{item.answer}</p>
				</article>
			{/each}
		</div>
	</section>

	<section class="space-y-4">
		<h2 class="text-xl font-semibold md:text-2xl">{copy.troubleshootingTitle}</h2>
		<div class="bg-card rounded-xl border p-5">
			<ul class="text-muted-foreground list-disc space-y-2 pl-5 text-sm leading-7">
				{#each copy.troubleshootingItems as item (item)}
					<li>{item}</li>
				{/each}
			</ul>
		</div>
	</section>

	<section class="bg-muted/40 text-muted-foreground rounded-xl border p-4 text-xs leading-6">
		{copy.dataNote}
	</section>
</main>
