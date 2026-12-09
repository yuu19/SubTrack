import type { AppLocale } from '@subtrack/domain/constant';
import type { FAQItem } from './site-content';

type LandingPageCopy = {
	headTitle: string;
	headDescription: string;
	hero: {
		title: [string, string];
		description: string;
		cta: string;
		notificationCta: string;
		demo: string;
		note: string;
		screenshot: string;
		caption: string;
		imageAlt: string;
	};
	features: {
		title: string;
		items: { heading: string; description: string }[];
		pushGuide: string;
	};
	pricing: {
		title: string;
		freePrice: string;
		freeDescription: string;
		premiumDescription: string;
		monthly: { label: string; price: string };
		lifetime: { label: string; price: string };
		note: string;
		termsLink: string;
	};
	privacy: { title: string; description: string; link: string };
	faq: { title: string; items: FAQItem[]; more: string };
	final: { title: string; description: string };
};

export const landingPageCopy: Record<AppLocale, LandingPageCopy> = {
	ja: {
		headTitle: 'サブスク管理アプリ | 次回の支払いと固定費がわかる SubTrack',
		headDescription:
			'サブスクの金額と次回支払日を一覧で確認。更新前にメールやプッシュ通知を受け取れます。銀行連携なしで、5件まで無料。',
		hero: {
			title: ['サブスクの支払い、', '次はいつ、いくら？'],
			description:
				'サービスごとの料金と次回支払日、月あたりの合計を確認。更新前に通知を受け取って、続けるか見直すかを決められます。',
			cta: 'Googleで無料で始める',
			notificationCta: 'Googleでログインして確認',
			demo: 'ログイン不要のデモ',
			note: '5件まで無料。銀行口座やカードの連携は不要です。',
			screenshot: 'サブスク一覧',
			caption: '実際の管理画面（サンプルデータ）',
			imageAlt: 'サブスク一覧。サービスの料金、次回支払日、通知設定が表示されています。'
		},
		features: {
			title: '登録から、更新前の見直しまで',
			items: [
				{
					heading: '管理したい契約だけを登録',
					description:
						'サービス名、料金、支払い周期、次回の請求予定日を入力します。初回支払日が分からなくても登録できます。'
				},
				{
					heading: '支払日の前に知らせる',
					description:
						'何日前に通知するかを設定します。メールで受け取れるほか、対応する端末ではプッシュ通知も利用できます。'
				},
				{
					heading: '次の支払いと、固定費の合計を見る',
					description:
						'カレンダーで請求が重なる日を確認。分析画面では年払いも月額に換算して、固定費の内訳を見直せます。'
				}
			],
			pushGuide: '端末ごとのプッシュ通知設定'
		},
		pricing: {
			title: '料金',
			freePrice: '0円',
			freeDescription:
				'有効なサブスクを5件まで登録。支払日の確認、更新前の通知、カレンダー、基本の分析を利用できます。',
			premiumDescription:
				'登録件数の上限を解除。CSVの入出力、独自のカテゴリーや支払い方法の追加、サブスク画像のアップロードが使えます。',
			monthly: { label: '月払い（自動更新）', price: '300円 / 月' },
			lifetime: { label: '買い切り（自動更新なし）', price: '3,000円' },
			note: '日本円の価格は税込です。月払いは初回に7日間の無料体験が適用される場合があります。最終的な価格・通貨は購入画面でご確認ください。',
			termsLink: '有料プランの販売条件'
		},
		privacy: {
			title: '明細を連携せずに使えます',
			description:
				'Googleアカウントでログインし、管理したい契約を入力します。SubTrackの有料プランの決済はStripeが処理し、カード番号はSubTrackに保存されません。',
			link: 'プライバシーポリシー'
		},
		faq: {
			title: 'よくある質問',
			more: 'すべての質問を見る',
			items: [
				{
					question: '登録したサブスクの解約もできますか？',
					answer:
						'SubTrackは支払い予定を管理するアプリです。契約の変更や解約は、各サービスで手続きしてください。'
				},
				{
					question: 'スマホのホーム画面に追加できますか？',
					answer:
						'対応ブラウザではホーム画面に追加できます。iPhone・iPadでプッシュ通知を受け取るには、ホーム画面に追加したSubTrackから設定します。',
					link: { href: '/push', label: '端末別の設定手順を見る' }
				},
				{
					question: 'SubTrackの月払いはどこで解約しますか？',
					answer:
						'ログイン後、設定からお支払い管理ページを開き、次回更新日の24時間前までに手続きしてください。'
				}
			]
		},
		final: {
			title: '次に支払うサブスクを、まず1件。',
			description: 'いつ、いくら支払うか、気になる契約から記録してみてください。'
		}
	},
	en: {
		headTitle: 'Track Subscription Costs and Renewal Dates | SubTrack',
		headDescription:
			'See what your subscriptions cost, when they renew, and get reminded before you pay. Track up to five for free without linking a bank account.',
		hero: {
			title: ['See what you pay', 'and when it renews.'],
			description:
				'Track subscription prices, upcoming payments, and your monthly total. Get a reminder before a renewal so you have time to decide whether to keep it.',
			cta: 'Start free with Google',
			notificationCta: 'Sign in with Google to review',
			demo: 'Try the demo without signing in',
			note: 'Free for up to five subscriptions. No bank or card connection required.',
			screenshot: 'Subscriptions',
			caption: 'Actual SubTrack screen with sample data',
			imageAlt:
				'Subscription list showing the price, next payment date, and reminder timing for example services.'
		},
		features: {
			title: 'From adding a subscription to reviewing a renewal',
			items: [
				{
					heading: 'Add the subscriptions you want to track',
					description:
						'Enter the service name, price, billing cycle, and next scheduled billing date. You don’t need to know the first payment date.'
				},
				{
					heading: 'Get reminded before you pay',
					description:
						'Choose how many days ahead to be reminded. Use email or set up push notifications on a supported device.'
				},
				{
					heading: 'Check upcoming bills and your monthly total',
					description:
						'See when bills fall on the same day. Analytics converts annual payments into monthly amounts so you can compare recurring costs.'
				}
			],
			pushGuide: 'Set up push notifications on your device'
		},
		pricing: {
			title: 'Pricing',
			freePrice: '$0',
			freeDescription:
				'Track up to five active subscriptions, with renewal reminders, the billing calendar, and basic spending insights.',
			premiumDescription:
				'Remove the subscription limit, import and export CSVs, add custom categories and payment methods, and upload subscription images.',
			monthly: { label: 'Monthly (auto-renews)', price: '$1.99 / month' },
			lifetime: { label: 'Lifetime (one payment)', price: '$19' },
			note: 'A 7-day trial may apply to your first monthly upgrade. Check the final price and currency at checkout.',
			termsLink: 'Paid plan terms'
		},
		privacy: {
			title: 'No need to connect your bank',
			description:
				'Sign in with Google and enter the subscriptions you choose to track. Stripe handles payments for SubTrack’s paid plans. SubTrack does not store your card number.',
			link: 'Privacy policy'
		},
		faq: {
			title: 'Frequently asked questions',
			more: 'See all questions',
			items: [
				{
					question: 'Can I cancel a tracked subscription here?',
					answer:
						'SubTrack tracks upcoming payments. To change or cancel a subscription you track, contact the service that bills you.'
				},
				{
					question: 'Can I add SubTrack to my phone’s home screen?',
					answer:
						'Yes, on supported browsers. On iPhone and iPad, open the home-screen version of SubTrack to set up push notifications.',
					link: { href: '/push', label: 'See instructions for your device' }
				},
				{
					question: 'How do I cancel SubTrack’s monthly plan?',
					answer:
						'Sign in, open billing management from Settings, and cancel at least 24 hours before your next renewal.'
				}
			]
		},
		final: {
			title: 'Start with your next bill.',
			description: 'Add one subscription and see when it’s due.'
		}
	}
};
