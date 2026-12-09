import type { AppLocale, SubscriptionCurrency } from '@subtrack/domain/constant';
import privacyPolicySource from '../../../../../docs/プライバシーポリシー.md?raw';
import privacyPolicySourceEn from '../../../../../docs/privacy-policy.en.md?raw';
import termsOfServiceSource from '../../../../../docs/利用規約.md?raw';
import termsOfServiceSourceEn from '../../../../../docs/terms-of-service.en.md?raw';

export type ContentBlock =
	| {
			type: 'paragraph';
			text: string;
	  }
	| {
			type: 'list';
			ordered: boolean;
			items: string[];
	  };

export type ContentSection = {
	heading: string;
	blocks: ContentBlock[];
};

export type MarkdownDocument = {
	title: string;
	updatedAt: string;
	sections: ContentSection[];
};

export type LegalPageCopy = {
	headTitle: string;
	headDescription: string;
	eyebrow: string;
	updatedLabel: string;
};

export type FAQItem = {
	question: string;
	answer: string;
	link?: {
		href: string;
		label: string;
	};
};

export type FAQCategory = {
	title: string;
	items: FAQItem[];
};

export type FAQPageCopy = {
	headTitle: string;
	headDescription: string;
	eyebrow: string;
	title: string;
	description: string;
	categories: FAQCategory[];
};

export type CommerceRow = {
	label: string;
	value: string;
};

export type CommercePageCopy = {
	headTitle: string;
	headDescription: string;
	eyebrow: string;
	title: string;
	description: string;
	rows: CommerceRow[];
	note: string;
};

export type DemoSubscriptionCycle = 'monthly' | 'quarterly' | 'yearly';

export type DemoSubscriptionSample = {
	id: number;
	userId: string | null;
	serviceName: string;
	color: string;
	cycle: DemoSubscriptionCycle;
	amount: number;
	currency: SubscriptionCurrency;
	firstPaymentDate: string;
	nextBillingAt: string;
	daysUntilNextBilling: number;
	notifyDaysBefore: number;
	isSample: boolean;
	note: string;
};

export type DemoPageCopy = {
	headTitle: string;
	headDescription: string;
	badge: string;
	noticeTitle: string;
	notice: string;
	hero: {
		eyebrow: string;
		title: string;
		description: string;
		primaryAction: string;
		secondaryAction: string;
	};
	tabs: {
		subscriptions: string;
		calendar: string;
		analytics: string;
	};
	common: {
		monthlyTotal: string;
		yearlyTotal: string;
		activeSubscriptions: string;
		nextBilling: string;
		amount: string;
		cycle: string;
		notification: string;
		firstPayment: string;
	};
	cycleLabels: Record<DemoSubscriptionCycle, string>;
	subscriptions: {
		title: string;
		description: string;
		addTitle: string;
		addDescription: string;
		addAction: string;
		resetAction: string;
		tableTitle: string;
		pushEnable: string;
		pushDisable: string;
		pushEnabled: string;
		pushDisabled: string;
		pushHint: string;
		formServiceName: string;
		formColor: string;
		formColorDescription: string;
		formAmount: string;
		formCycle: string;
		formFirstPayment: string;
		formNotify: string;
	};
	calendar: {
		title: string;
		description: string;
	};
	analytics: {
		title: string;
		description: string;
		monthly: string;
		yearly: string;
		totalLabel: string;
		breakdownTitle: string;
		shareLabel: string;
		topServiceLabel: string;
		subscriptionCountLabel: string;
		breakdownCountLabel: string;
		periodHintMonthly: string;
		periodHintYearly: string;
	};
	operations: {
		addedMessage: string;
		resetMessage: string;
		pushEnabledMessage: string;
		pushDisabledMessage: string;
		editBlockedMessage: string;
		deleteBlockedMessage: string;
		selectedEventMessage: string;
	};
	samples: {
		initialSubscriptions: DemoSubscriptionSample[];
		addCandidate: DemoSubscriptionSample;
	};
};

const headingPattern = /^##\s+(.+)$/;
const listPattern = /^\s*(\d+\.)\s+(.+)$/;
const bulletPattern = /^\s*[*-]\s+(.+)$/;

const normalizeInline = (value: string) =>
	value
		.replace(/\*\*(.*?)\*\*/g, '$1')
		.replace(/\[(.*?)\]\((.*?)\)/g, '$1')
		.trim();

const extractUpdatedAt = (lines: string[]): string => {
	const updatedAtLine = lines.find(
		(line) => line.startsWith('最終更新日：') || line.startsWith('Last updated:')
	);

	if (!updatedAtLine) return '';

	return normalizeInline(updatedAtLine.replace(/^(最終更新日：|Last updated:\s*)/, ''));
};

const parseListItem = (line: string) => {
	const orderedMatch = line.match(listPattern);
	if (orderedMatch) {
		return {
			ordered: true,
			text: normalizeInline(orderedMatch[2])
		};
	}

	const bulletMatch = line.match(bulletPattern);
	if (bulletMatch) {
		return {
			ordered: false,
			text: normalizeInline(bulletMatch[1])
		};
	}

	return null;
};

const parseDocument = (source: string): MarkdownDocument => {
	const lines = source.split(/\r?\n/);
	const title = normalizeInline(
		lines.find((line) => line.startsWith('# '))?.replace(/^#\s+/, '') ?? ''
	);
	const updatedAt = extractUpdatedAt(lines);

	const sections: ContentSection[] = [];
	let currentSection: ContentSection | null = null;
	let blockLines: string[] = [];

	const flushBlock = () => {
		if (!currentSection || blockLines.length === 0) return;

		const filtered = blockLines
			.map((line) => line.trimEnd())
			.filter((line) => line.trim().length > 0);
		blockLines = [];
		if (filtered.length === 0) return;

		const parsedItems = filtered.map(parseListItem);
		const allListItems = parsedItems.every(Boolean);

		if (allListItems) {
			currentSection.blocks.push({
				type: 'list',
				ordered: parsedItems[0]?.ordered ?? false,
				items: parsedItems.map((item) => item?.text ?? '')
			});
			return;
		}

		const text = normalizeInline(filtered.join(' '));
		if (text && text !== '以上') {
			currentSection.blocks.push({
				type: 'paragraph',
				text
			});
		}
	};

	const flushSection = () => {
		flushBlock();
		if (currentSection) {
			sections.push(currentSection);
		}
		currentSection = null;
	};

	for (const line of lines) {
		const headingMatch = line.match(headingPattern);
		if (headingMatch) {
			flushSection();
			currentSection = {
				heading: normalizeInline(headingMatch[1]),
				blocks: []
			};
			continue;
		}

		if (!currentSection) continue;

		if (line.trim().length === 0) {
			flushBlock();
			continue;
		}

		blockLines.push(line);
	}

	flushSection();

	return {
		title,
		updatedAt,
		sections
	};
};

export const termsDocuments: Record<AppLocale, MarkdownDocument> = {
	ja: parseDocument(termsOfServiceSource),
	en: parseDocument(termsOfServiceSourceEn)
};

export const privacyDocuments: Record<AppLocale, MarkdownDocument> = {
	ja: parseDocument(privacyPolicySource),
	en: parseDocument(privacyPolicySourceEn)
};

export const termsPageCopy: Record<AppLocale, LegalPageCopy> = {
	ja: {
		headTitle: '利用規約 | SubTrack',
		headDescription: 'SubTrack の利用規約です。',
		eyebrow: '利用規約',
		updatedLabel: '最終更新日'
	},
	en: {
		headTitle: 'Terms of Service | SubTrack',
		headDescription: 'Read the SubTrack terms of service.',
		eyebrow: 'Terms of Service',
		updatedLabel: 'Last updated'
	}
};

export const privacyPageCopy: Record<AppLocale, LegalPageCopy> = {
	ja: {
		headTitle: 'プライバシーポリシー | SubTrack',
		headDescription: 'SubTrack のプライバシーポリシーです。',
		eyebrow: 'プライバシーポリシー',
		updatedLabel: '最終更新日'
	},
	en: {
		headTitle: 'Privacy Policy | SubTrack',
		headDescription: 'Read the SubTrack privacy policy.',
		eyebrow: 'Privacy Policy',
		updatedLabel: 'Last updated'
	}
};

export const demoPageCopy: Record<AppLocale, DemoPageCopy> = {
	ja: {
		headTitle: '公開デモ | SubTrack',
		headDescription:
			'SubTrack の公開デモです。サンプルデータだけでサブスク一覧、カレンダー、分析、通知確認を疑似操作できます。',
		badge: 'Demo Mode',
		noticeTitle: '公開デモ',
		notice:
			'サンプルデータのみを使用します。保存、通知送信、Push登録、決済、実アカウントの更新は発生しません。',
		hero: {
			eyebrow: 'SubTrack の使用例',
			title: 'ログイン前に、サブスク管理の流れを試せます。',
			description:
				'Netflix、Spotify、Notion、Adobe Creative Cloud などのサンプル契約を使って、追加、請求予定、通知設定、分析切替をブラウザ内だけで体験できます。',
			primaryAction: '実際に始める',
			secondaryAction: 'LPに戻る'
		},
		tabs: {
			subscriptions: 'Subscriptions',
			calendar: 'Calendar',
			analytics: 'Analysis'
		},
		common: {
			monthlyTotal: '月額換算',
			yearlyTotal: '年額換算',
			activeSubscriptions: '登録中',
			nextBilling: '次回請求',
			amount: '金額',
			cycle: '周期',
			notification: '通知',
			firstPayment: '初回支払日'
		},
		cycleLabels: {
			monthly: '月額',
			quarterly: '3ヶ月ごと',
			yearly: '年額'
		},
		subscriptions: {
			title: 'サブスク一覧',
			description:
				'実アプリと同じ流れでサンプル契約を確認できます。追加とPush切替はブラウザ内のローカル状態だけを更新します。',
			addTitle: 'Google One を追加',
			addDescription:
				'実フォームに近い項目を入力できます。送信してもDBやAPIには接続せず、デモ内の一覧だけを更新します。',
			addAction: '追加する',
			resetAction: 'リセット',
			tableTitle: '登録済みサンプル',
			pushEnable: '通知を有効化',
			pushDisable: '通知を無効化',
			pushEnabled: 'Push有効',
			pushDisabled: 'Push無効',
			pushHint: 'デモではブラウザ許可やPush登録は行わず、表示状態だけを切り替えます。',
			formServiceName: 'サービス名',
			formColor: '色',
			formColorDescription: 'カレンダーと分析画面で使う表示色です。',
			formAmount: '金額',
			formCycle: '支払い周期',
			formFirstPayment: '初回支払日',
			formNotify: '通知タイミング'
		},
		calendar: {
			title: 'カレンダー',
			description: '2026年6月のサンプル請求予定を、実カレンダー表示に近い形で確認できます。'
		},
		analytics: {
			title: '分析',
			description: '月額換算と年額換算を切り替え、サービス別の割合を確認できます。',
			monthly: '月額',
			yearly: '年額',
			totalLabel: '合計',
			breakdownTitle: 'サービス別内訳',
			shareLabel: '割合',
			topServiceLabel: '最大の支出',
			subscriptionCountLabel: '登録数',
			breakdownCountLabel: '内訳数',
			periodHintMonthly: '年額契約は月額換算で表示します。',
			periodHintYearly: '月額契約は年額換算で表示します。'
		},
		operations: {
			addedMessage: 'Google One をデモ一覧に追加しました。',
			resetMessage: 'デモを初期状態に戻しました。',
			pushEnabledMessage: 'Push通知の表示状態を有効にしました。実際の登録は行っていません。',
			pushDisabledMessage: 'Push通知の表示状態を無効にしました。実際の登録解除は行っていません。',
			editBlockedMessage: 'デモでは編集内容を保存しません。',
			deleteBlockedMessage: 'デモでは契約を削除しません。',
			selectedEventMessage: 'カレンダー予定を選択しました。'
		},
		samples: {
			initialSubscriptions: [
				{
					id: 1,
					userId: null,
					serviceName: 'Netflix',
					color: 'red',
					cycle: 'monthly',
					amount: 15.49,
					currency: 'USD',
					firstPaymentDate: '2026-06-15',
					nextBillingAt: '2026-06-15',
					daysUntilNextBilling: 2,
					notifyDaysBefore: 3,
					isSample: true,
					note: '週末前に視聴状況を確認'
				},
				{
					id: 2,
					userId: null,
					serviceName: 'Spotify',
					color: 'green',
					cycle: 'monthly',
					amount: 11.99,
					currency: 'USD',
					firstPaymentDate: '2026-06-21',
					nextBillingAt: '2026-06-21',
					daysUntilNextBilling: 8,
					notifyDaysBefore: 1,
					isSample: true,
					note: '家族プラン移行を検討'
				},
				{
					id: 3,
					userId: null,
					serviceName: 'Notion',
					color: 'purple',
					cycle: 'yearly',
					amount: 120,
					currency: 'USD',
					firstPaymentDate: '2026-06-28',
					nextBillingAt: '2026-06-28',
					daysUntilNextBilling: 15,
					notifyDaysBefore: 7,
					isSample: true,
					note: '年額更新前にワークスペースを確認'
				},
				{
					id: 4,
					userId: null,
					serviceName: 'Adobe Creative Cloud',
					color: 'orange',
					cycle: 'monthly',
					amount: 59.99,
					currency: 'USD',
					firstPaymentDate: '2026-06-20',
					nextBillingAt: '2026-06-20',
					daysUntilNextBilling: 7,
					notifyDaysBefore: 3,
					isSample: true,
					note: '使っているアプリを棚卸し'
				},
				{
					id: 5,
					userId: null,
					serviceName: 'Figma',
					color: 'yellow',
					cycle: 'quarterly',
					amount: 45,
					currency: 'USD',
					firstPaymentDate: '2026-06-18',
					nextBillingAt: '2026-06-18',
					daysUntilNextBilling: 5,
					notifyDaysBefore: 7,
					isSample: true,
					note: '共同編集メンバーを確認'
				}
			],
			addCandidate: {
				id: 100,
				userId: null,
				serviceName: 'Google One',
				color: 'blue',
				cycle: 'monthly',
				amount: 2.99,
				currency: 'USD',
				firstPaymentDate: '2026-06-24',
				nextBillingAt: '2026-06-24',
				daysUntilNextBilling: 11,
				notifyDaysBefore: 3,
				isSample: true,
				note: 'ストレージ容量を確認'
			}
		}
	},
	en: {
		headTitle: 'Public Demo | SubTrack',
		headDescription:
			'Try the SubTrack public demo with sample-only subscriptions, calendar events, analytics, and reminder states.',
		badge: 'Demo Mode',
		noticeTitle: 'Public demo',
		notice:
			'This uses sample data only. It does not save data, send reminders, register push notifications, start payments, or update a real account.',
		hero: {
			eyebrow: 'SubTrack example workflow',
			title: 'Try the subscription workflow before signing in.',
			description:
				'Use sample subscriptions such as Netflix, Spotify, Notion, and Adobe Creative Cloud to try adding an item, reviewing billing dates, toggling reminders, and switching analysis views in your browser only.',
			primaryAction: 'Start for real',
			secondaryAction: 'Back to landing'
		},
		tabs: {
			subscriptions: 'Subscriptions',
			calendar: 'Calendar',
			analytics: 'Analysis'
		},
		common: {
			monthlyTotal: 'Monthly equivalent',
			yearlyTotal: 'Yearly equivalent',
			activeSubscriptions: 'Active',
			nextBilling: 'Next billing',
			amount: 'Amount',
			cycle: 'Cycle',
			notification: 'Reminder',
			firstPayment: 'First payment'
		},
		cycleLabels: {
			monthly: 'Monthly',
			quarterly: 'Every 3 months',
			yearly: 'Yearly'
		},
		subscriptions: {
			title: 'Subscriptions',
			description:
				'Review sample subscriptions with a flow close to the signed-in app. Adding items and toggling push only updates local browser state.',
			addTitle: 'Add Google One',
			addDescription:
				'This form mirrors the real inputs, but it does not connect to the database or an API. It only updates the demo list.',
			addAction: 'Add',
			resetAction: 'Reset',
			tableTitle: 'Sample subscriptions',
			pushEnable: 'Enable reminders',
			pushDisable: 'Disable reminders',
			pushEnabled: 'Push enabled',
			pushDisabled: 'Push disabled',
			pushHint:
				'The demo does not request browser permission or register Push. It only changes the visible state.',
			formServiceName: 'Service name',
			formColor: 'Color',
			formColorDescription: 'Used for calendar and analysis views.',
			formAmount: 'Amount',
			formCycle: 'Billing cycle',
			formFirstPayment: 'First payment date',
			formNotify: 'Reminder timing'
		},
		calendar: {
			title: 'Calendar',
			description:
				'Review sample billing events for June 2026 in a view close to the real calendar.'
		},
		analytics: {
			title: 'Analysis',
			description: 'Switch between monthly and yearly equivalents and review service shares.',
			monthly: 'Monthly',
			yearly: 'Yearly',
			totalLabel: 'Total',
			breakdownTitle: 'Service breakdown',
			shareLabel: 'Share',
			topServiceLabel: 'Top service',
			subscriptionCountLabel: 'Subscriptions',
			breakdownCountLabel: 'Breakdowns',
			periodHintMonthly: 'Annual plans are shown as monthly equivalents.',
			periodHintYearly: 'Monthly plans are shown as yearly equivalents.'
		},
		operations: {
			addedMessage: 'Google One was added to the demo list.',
			resetMessage: 'The demo was reset to its initial state.',
			pushEnabledMessage: 'Push is shown as enabled. No real registration was created.',
			pushDisabledMessage: 'Push is shown as disabled. No real registration was removed.',
			editBlockedMessage: 'The demo does not save edits.',
			deleteBlockedMessage: 'The demo does not delete subscriptions.',
			selectedEventMessage: 'Calendar event selected.'
		},
		samples: {
			initialSubscriptions: [
				{
					id: 1,
					userId: null,
					serviceName: 'Netflix',
					color: 'red',
					cycle: 'monthly',
					amount: 1490,
					currency: 'JPY',
					firstPaymentDate: '2026-06-15',
					nextBillingAt: '2026-06-15',
					daysUntilNextBilling: 2,
					notifyDaysBefore: 3,
					isSample: true,
					note: 'Review watch usage before the weekend'
				},
				{
					id: 2,
					userId: null,
					serviceName: 'Spotify',
					color: 'green',
					cycle: 'monthly',
					amount: 980,
					currency: 'JPY',
					firstPaymentDate: '2026-06-21',
					nextBillingAt: '2026-06-21',
					daysUntilNextBilling: 8,
					notifyDaysBefore: 1,
					isSample: true,
					note: 'Consider whether a family plan fits'
				},
				{
					id: 3,
					userId: null,
					serviceName: 'Notion',
					color: 'purple',
					cycle: 'yearly',
					amount: 12000,
					currency: 'JPY',
					firstPaymentDate: '2026-06-28',
					nextBillingAt: '2026-06-28',
					daysUntilNextBilling: 15,
					notifyDaysBefore: 7,
					isSample: true,
					note: 'Review workspace usage before annual renewal'
				},
				{
					id: 4,
					userId: null,
					serviceName: 'Adobe Creative Cloud',
					color: 'orange',
					cycle: 'monthly',
					amount: 3280,
					currency: 'JPY',
					firstPaymentDate: '2026-06-20',
					nextBillingAt: '2026-06-20',
					daysUntilNextBilling: 7,
					notifyDaysBefore: 3,
					isSample: true,
					note: 'Check which apps are still in use'
				},
				{
					id: 5,
					userId: null,
					serviceName: 'Figma',
					color: 'yellow',
					cycle: 'quarterly',
					amount: 4500,
					currency: 'JPY',
					firstPaymentDate: '2026-06-18',
					nextBillingAt: '2026-06-18',
					daysUntilNextBilling: 5,
					notifyDaysBefore: 7,
					isSample: true,
					note: 'Review collaborating seats'
				}
			],
			addCandidate: {
				id: 100,
				userId: null,
				serviceName: 'Google One',
				color: 'blue',
				cycle: 'monthly',
				amount: 250,
				currency: 'JPY',
				firstPaymentDate: '2026-06-24',
				nextBillingAt: '2026-06-24',
				daysUntilNextBilling: 11,
				notifyDaysBefore: 3,
				isSample: true,
				note: 'Review storage usage'
			}
		}
	}
};

export const faqPageCopy: Record<'ja' | 'en', FAQPageCopy> = {
	ja: {
		headTitle: 'よくある質問 | SubTrack',
		headDescription:
			'SubTrack のよくある質問です。無料プラン、Premium、通知、通信が不安定なときの使い方、課金管理などをまとめています。',
		eyebrow: 'SubTrack FAQ',
		title: 'よくある質問',
		description: 'SubTrack を使うときによくある質問をまとめています。',
		categories: [
			{
				title: 'アカウントとプラン',
				items: [
					{
						question: '無料プランでは何件まで登録できますか？',
						answer:
							'無料プランではサブスクリプションを最大5件まで登録できます。6件目以降を登録するには Premium へのアップグレードが必要です。'
					},
					{
						question: 'Premium では何が増えますか？',
						answer:
							'Premium では、サブスクリプション登録数の上限解除、CSV の書き出し・取り込み、カスタムカテゴリー・支払い方法、サブスク画像アップロードを利用できます。'
					},
					{
						question: '月額 Premium と買い切りの違いは何ですか？',
						answer:
							'月額 Premium は月額300円（税込）の継続課金です。Premium 買い切りは3,000円（税込）の一度だけのお支払いで、継続課金なしで Premium 機能を利用できます。海外からの購入では、購入画面で外貨表示になる場合があります。'
					},
					{
						question: 'Premium にトライアルはありますか？',
						answer:
							'月額 Premium には、初回アップグレード時に7日間の無料トライアルが適用される場合があります。課金状況は設定画面やお支払い管理ページで確認できます。'
					},
					{
						question: '有料プランの解約や請求情報の変更はどこで行いますか？',
						answer:
							'設定画面からお支払い管理ページへ移動して手続きします。プランの状態、次回の請求日、解約手続きなどを確認できます。'
					}
				]
			},
			{
				title: '通知とリマインド',
				items: [
					{
						question: '通知はどの方法で受け取れますか？',
						answer:
							'通知はアプリの通知、メール、またはその両方から選べます。設定した受け取り方法に合わせてお知らせします。'
					},
					{
						question: '何日前に通知するか変更できますか？',
						answer:
							'できます。ユーザーごとの既定値に加えて、サブスクリプション登録・編集時に通知日数を設定できます。当日通知も選択可能です。'
					},
					{
						question: 'アプリの通知を使うには何が必要ですか？',
						answer:
							'ブラウザで通知を許可する必要があります。通知が届かない場合は、ブラウザと端末の通知設定をご確認ください。',
						link: {
							href: 'https://subtracknotify.com/ja/push',
							label: 'Push通知の詳しい設定手順を見る'
						}
					},
					{
						question: '通知はいつ送信されますか？',
						answer:
							'登録した支払日と通知タイミングの設定に合わせて送信されます。アプリの通知とメールは、選んだ受け取り方法に応じて届きます。'
					}
				]
			},
			{
				title: 'データと利用環境',
				items: [
					{
						question: '通信が不安定なときでも使えますか？',
						answer:
							'一度表示した内容の確認や一部の追加操作はできます。通信が戻ると、あとから内容が反映されます。'
					},
					{
						question: '通信がないときにできない操作はありますか？',
						answer:
							'お支払いに関する手続きや、すぐに反映が必要な操作は通信が必要です。状況によっては編集や削除ができないこともあります。'
					},
					{
						question: 'アプリにはどのような情報が保存されますか？',
						answer:
							'アカウント情報、登録したサービス名、料金、支払日、カテゴリー、通知設定、お支払い管理に必要な情報などが、サービス提供のために利用されます。'
					},
					{
						question: 'クレジットカード情報は SubTrack に保存されますか？',
						answer:
							'クレジットカード情報は SubTrack ではなく、お支払いサービス側で管理されます。SubTrack では、お支払い状況を連携するために必要な情報のみを扱います。'
					}
				]
			}
		]
	},
	en: {
		headTitle: 'FAQ | SubTrack',
		headDescription:
			'Frequently asked questions for SubTrack, including plan limits, Premium, notifications, limited-connectivity use, and billing management.',
		eyebrow: 'SubTrack FAQ',
		title: 'Frequently asked questions',
		description: 'Answers to common questions about using SubTrack.',
		categories: [
			{
				title: 'Account and plans',
				items: [
					{
						question: 'How many subscriptions can I add on the free plan?',
						answer:
							'The free plan currently allows up to 5 tracked subscriptions. Adding a sixth subscription requires an upgrade to Premium.'
					},
					{
						question: 'What changes on Premium?',
						answer:
							'Premium unlocks unlimited subscription entries, CSV export and import, custom categories and payment methods, and subscription image uploads.'
					},
					{
						question: 'What is the difference between monthly Premium and Lifetime?',
						answer:
							'Monthly Premium is a recurring subscription shown as $1.99 per month in the English UI. Premium Lifetime is a one-time purchase shown as $19 in the English UI. Local currency and final pricing may be shown at checkout.'
					},
					{
						question: 'Is there a trial for Premium?',
						answer:
							'A 7-day free trial may apply to the first upgrade to monthly Premium. You can review billing status from the settings page and the billing management page.'
					},
					{
						question: 'Where do I manage cancellation or billing details?',
						answer:
							'You can open the billing management page from settings to review plan status, renewal timing, and cancellation options.'
					}
				]
			},
			{
				title: 'Notifications and reminders',
				items: [
					{
						question: 'Which notification methods are supported?',
						answer:
							'You can choose app notifications, email, or both. SubTrack sends reminders based on the method you select.'
					},
					{
						question: 'Can I change how many days in advance reminders are sent?',
						answer:
							'Yes. SubTrack stores a default reminder lead time per user and also lets you set reminder timing when creating or editing a subscription. Same-day reminders are supported.'
					},
					{
						question: 'What is required for app notifications?',
						answer:
							'You need to allow notifications in your browser. If reminders do not arrive, check browser and device notification settings first.',
						link: {
							href: 'https://subtracknotify.com/en/push',
							label: 'View the push notification setup guide'
						}
					},
					{
						question: 'When are reminders sent?',
						answer:
							'Reminders are sent based on each billing date and the reminder timing you choose. App notifications and email are sent according to your settings.'
					}
				]
			},
			{
				title: 'Data and usage environment',
				items: [
					{
						question: 'Can I still use the app when my connection is unstable?',
						answer:
							'You can still view information you already opened and in some cases add new items. When your connection returns, those changes are applied afterward.'
					},
					{
						question: 'Which actions need an internet connection?',
						answer:
							'Billing steps and actions that need an immediate update require an internet connection. Some edit or delete actions may also be limited depending on the situation.'
					},
					{
						question: 'What information does SubTrack store?',
						answer:
							'SubTrack uses account details, subscription names, amounts, billing dates, categories, notification settings, and billing-related information needed to provide the service.'
					},
					{
						question: 'Does SubTrack store my credit card details?',
						answer:
							'No. Card details are handled by the payment provider. SubTrack only uses the information needed to keep billing status connected.'
					}
				]
			}
		]
	}
};

export const commercePageCopy: Record<'ja' | 'en', CommercePageCopy> = {
	ja: {
		headTitle: '特定商取引法に基づく表記 | SubTrack',
		headDescription: 'SubTrack の特定商取引法に基づく表記です。',
		eyebrow: 'Legal Notice',
		title: '特定商取引法に基づく表記',
		description: 'SubTrack の有料プランに関する販売条件を記載しています。',
		rows: [
			{ label: '販売事業者', value: 'SubTrack 運営者' },
			{
				label: '運営責任者',
				value: '請求があった場合、法令に基づき遅滞なく電子メールで開示いたします。'
			},
			{
				label: '所在地',
				value: '請求があった場合、法令に基づき遅滞なく電子メールで開示いたします。'
			},
			{
				label: '電話番号',
				value: '請求があった場合、法令に基づき遅滞なく電子メールで開示いたします。'
			},
			{
				label: 'お問い合わせ先',
				value: 'legal@subtracknotify.com'
			},
			{
				label: '販売価格',
				value:
					'Premium 月額300円（税込）、Premium 買い切り3,000円（税込）。海外からの購入では、購入画面で外貨表示になる場合があります。購入画面に異なる表示がある場合は、購入画面の表示を優先します。'
			},
			{
				label: '商品代金以外の必要料金',
				value: 'インターネット接続に必要な通信料はお客様のご負担となります。'
			},
			{
				label: '代金の支払方法',
				value: 'クレジットカード決済など、購入画面で案内する方法によりお支払いいただきます。'
			},
			{
				label: '代金の支払時期',
				value:
					'サブスクリプションは、無料お試しが適用される場合は無料お試し終了後、その後は各更新時に課金されます。買い切りはお申し込み時に課金されます。'
			},
			{ label: 'サービスの提供時期', value: '決済完了後、直ちにご利用いただけます。' },
			{
				label: '契約期間・自動更新',
				value:
					'サブスクリプションは月単位で自動更新されます。無料お試しは初回アップグレード時に7日間適用される場合があります。'
			},
			{
				label: '返品・キャンセルについて',
				value:
					'サブスクリプションの解約は、次回更新日の24時間前までにお支払い管理ページからお手続きください。デジタルサービスの性質上、決済完了後の返金は原則として行いません。ただし、法令上必要な場合を除きます。'
			},
			{
				label: '動作環境',
				value:
					'最新の主要ブラウザでの利用を想定しています。ご利用環境により一部機能が異なる場合があります。'
			}
		],
		note: '運営責任者、所在地、電話番号の開示を希望される場合は、購入前でも legal@subtracknotify.com までご請求ください。購入の判断に必要な時間を確保できるよう、法令に基づき遅滞なく電子メールで開示します。'
	},
	en: {
		headTitle: 'Legal Notice for Commercial Transactions | SubTrack',
		headDescription: 'Legal notice for commercial transactions for SubTrack.',
		eyebrow: 'Legal Notice',
		title: 'Legal Notice for Commercial Transactions',
		description: 'This page describes sales terms related to paid plans in SubTrack.',
		rows: [
			{ label: 'Seller', value: 'SubTrack Operator' },
			{
				label: 'Responsible person',
				value:
					'Will be disclosed by email without delay upon request in accordance with applicable law.'
			},
			{
				label: 'Address',
				value:
					'Will be disclosed by email without delay upon request in accordance with applicable law.'
			},
			{
				label: 'Phone number',
				value:
					'Will be disclosed by email without delay upon request in accordance with applicable law.'
			},
			{
				label: 'Contact',
				value: 'legal@subtracknotify.com'
			},
			{
				label: 'Sales price',
				value:
					'Premium is $1.99 per month, and Premium Lifetime is $19. Local currency may be shown at checkout. The default JPY prices are JPY 300 per month and JPY 3,000 for Premium Lifetime. If the purchase screen shows different details, the purchase screen prevails.'
			},
			{
				label: 'Additional fees',
				value:
					'Internet connection and communication charges are the responsibility of the customer.'
			},
			{
				label: 'Payment method',
				value:
					'Payment is made using the methods shown on the purchase screen, such as credit card payment.'
			},
			{
				label: 'Payment timing',
				value:
					'Subscriptions are charged after the free trial ends when a free trial applies, and then at each renewal. Lifetime Purchase is charged at the time of application.'
			},
			{
				label: 'Service delivery timing',
				value: 'The service becomes available immediately after payment is completed.'
			},
			{
				label: 'Term and renewal',
				value:
					'Subscriptions renew automatically monthly. A 7-day free trial may apply to the first upgrade.'
			},
			{
				label: 'Returns and cancellation',
				value:
					'Subscription cancellation should be completed from the billing management page at least 24 hours before the next renewal date. Due to the nature of digital services, payments are generally non-refundable after completion, except when required by law.'
			},
			{
				label: 'Recommended environment',
				value:
					'Use on the latest major browsers is expected. Some functions may vary depending on the environment.'
			}
		],
		note: 'To request disclosure of the responsible person, address, or phone number, contact legal@subtracknotify.com before purchase if needed. The information will be disclosed by email without delay in accordance with applicable law so that there is sufficient time for purchase decisions.'
	}
};
