<script module lang="ts">
	export type Candidate = {
		id: number;
		fieldsToReview: string[];
		serviceName: string;
		planName?: string | null;
		amount?: number | null;
		currency?: string | null;
		cycle?: string | null;
		lastPaymentDate?: string | null;
		firstPaymentDate?: string | null;
		nextBillingDate?: string | null;
		billingDay?: number | 'last_day' | null;
	};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { suggestBilling } from './billing-suggestion';
	import { BILLING_CYCLES, matchesBillingDay } from '@subtrack/domain/billing-dates';
	import { SUPPORTED_CURRENCIES } from '@subtrack/domain/constant';
	import { Button } from '$lib/components/ui/button';

	let {
		candidates,
		endpoint,
		today,
		ja
	}: {
		candidates: Candidate[];
		endpoint: string;
		today: string;
		ja: boolean;
	} = $props();
	const schedules = $state(
		untrack(() =>
			candidates.map((item) => ({
				cycle: item.cycle ?? '',
				day: String(item.billingDay ?? ''),
				date: item.nextBillingDate ?? ''
			}))
		)
	);
	let ids = $state<number[]>([]);
	let pending = $state(false);
	let approved = $state(false);
	let failed = $state(false);
	let issues = $state<{ id: number; status: string; fieldsToReview?: string[] }[]>([]);
	const cycles = $derived({
		monthly: ja ? '毎月' : 'Monthly',
		quarterly: ja ? '3か月ごと' : 'Quarterly',
		yearly: ja ? '毎年' : 'Yearly'
	});

	function readCandidate(form: FormData, id: number) {
		const field = (key: string) => String(form.get(id + '-' + key) ?? '').trim();
		const day = field('billingDay');
		return {
			id,
			...(field('scheduleConfirmed') ? { scheduleConfirmed: true } : {}),
			input: {
				serviceName: field('serviceName'),
				planName: field('planName') || null,
				amount: field('amount') ? Number(field('amount')) : null,
				currency: field('currency'),
				cycle: field('cycle'),
				firstPaymentDate: field('firstPaymentDate') || null,
				nextBillingDate: field('nextBillingDate'),
				billingDay: day === 'last_day' ? day : Number(day)
			}
		};
	}

	async function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		if (pending || !ids.length) return;
		const form = new FormData(event.currentTarget);
		const selected = candidates
			.filter((item) => ids.includes(item.id))
			.map((item) => readCandidate(form, item.id));
		pending = true;
		failed = false;
		issues = [];
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ candidates: selected })
			});
			if (response.status === 422) {
				issues = ((await response.json()) as { issues: typeof issues }).issues;
				return;
			}
			if (response.status !== 204) throw new Error();
			approved = true;
		} catch {
			failed = true;
		} finally {
			pending = false;
		}
	}
</script>

{#if approved}
	<p role="status">
		{ja
			? '選択した候補を承認しました。ChatGPTに戻って登録を続けてください。'
			: 'Approved. Return to ChatGPT to finish importing.'}
	</p>
{:else}
	<p>
		{ja
			? '登録する候補を選び、内容を確認・修正してください。リンクは作成から15分間有効です。'
			: 'Select candidates to review and edit. The link expires 15 minutes after preparation.'}
	</p>
	<form onsubmit={submit} class="space-y-5">
		{#each candidates as item, index (item.id)}
			{@const schedule = schedules[index]}
			{@const last = item.lastPaymentDate}
			{@const needsConfirmation = last && (!item.billingDay || !item.nextBillingDate)}
			{@const estimate = suggestBilling(last, today, schedule.cycle, schedule.day)}
			{@const selected = ids.includes(item.id)}
			{@const issue = issues.find((row) => row.id === item.id)}
			<section class="space-y-4 rounded-xl border p-4">
				<label class="flex items-center gap-3 font-medium">
					<input
						type="checkbox"
						bind:group={ids}
						value={item.id}
						disabled={pending}
						class="size-5 shrink-0"
					/>
					<span class="min-w-0 break-words"
						>{item.serviceName}{item.planName ? ' · ' + item.planName : ''}</span
					>
				</label>
				{#if !selected}
					<p class="text-muted-foreground text-sm">
						{item.amount ?? '—'}
						{item.currency ?? ''} · {item.cycle ? cycles[item.cycle as keyof typeof cycles] : '—'} · {item.nextBillingDate ??
							'—'}
						{#if item.fieldsToReview.length}<span class="block font-medium"
								>{ja ? '要確認' : 'Needs review'}</span
							>{/if}
					</p>
				{/if}
				<fieldset hidden={!selected} disabled={!selected || pending}>
					<legend class="sr-only">{item.serviceName}</legend>
					{#if last && (needsConfirmation || item.fieldsToReview.length || estimate?.stale)}
						<aside class="bg-muted mb-4 space-y-2 rounded-lg p-3 text-sm">
							<p>{ja ? '直近の支払日' : 'Last payment'} · {last}</p>
							{#if estimate?.stale}
								<p class="font-medium">
									{ja
										? '直近の支払いから次の請求予定日を過ぎています。契約が現在も継続していることを確認してください。'
										: 'An expected charge date has passed since the last payment. Check that the subscription is still active.'}
								</p>
							{/if}
							{#if last > today}
								<p>
									{ja
										? '未来の支払日からは推定できません。候補を作り直してください。'
										: 'Future payment date. Prepare a corrected candidate.'}
								</p>
							{:else if needsConfirmation && !schedule.cycle}
								<p>
									{ja
										? '請求周期を選ぶと推定できます。'
										: 'Select a cycle to estimate the next charge.'}
								</p>
							{:else if !schedule.day && matchesBillingDay(last, 'last_day')}
								<p>
									{ja
										? '月末の支払いです。固定日か月末かを確認し、請求日を選んでください。'
										: 'Month-end payment. Choose a fixed billing day or the last day of the month.'}
								</p>
							{:else if needsConfirmation && estimate}
								<p>
									{ja ? '推定' : 'Estimate'} · {cycles[schedule.cycle as keyof typeof cycles]} · {estimate.day ===
									'last_day'
										? ja
											? '月末'
											: 'Month end'
										: ja
											? estimate.day + '日'
											: 'Day ' + estimate.day}
									{#if !item.nextBillingDate}
										· {estimate.date}{/if}
								</p>
								<p>
									{ja
										? '支払日と請求周期を基に計算しています。実際の請求予定をご確認ください。'
										: 'Based on payment date and cycle. Verify against your actual schedule.'}
								</p>
								{#if !schedule.day || !schedule.date}
									<button
										type="button"
										class="font-medium underline underline-offset-4"
										onclick={() => {
											schedule.day ||= estimate.day;
											schedule.date ||= estimate.date;
										}}>{ja ? '空欄に推定値を入力' : 'Fill blank fields with estimate'}</button
									>
								{/if}
							{/if}
						</aside>
					{/if}
					<div class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
						<label
							>{ja ? 'サービス名' : 'Service'}<input
								required
								pattern=".*[^ ].*"
								maxlength="120"
								name={item.id + '-serviceName'}
								value={item.serviceName}
							/></label
						>
						<label
							>{ja ? 'プラン名（任意）' : 'Plan (optional)'}<input
								maxlength="120"
								name={item.id + '-planName'}
								value={item.planName ?? ''}
							/></label
						>
						<label
							>{ja ? '料金' : 'Amount'}<input
								required
								type="number"
								min="0"
								max="1000000"
								step="0.01"
								name={item.id + '-amount'}
								value={item.amount ?? ''}
							/>{#if issue?.fieldsToReview?.includes('amount')}<span
									role="alert"
									class="text-destructive block"
									>{ja ? '小数点以下は2桁までです。' : 'Use at most two decimal places.'}</span
								>{/if}</label
						>
						<label
							>{ja ? '通貨' : 'Currency'}<select
								required
								name={item.id + '-currency'}
								value={item.currency ?? ''}
							>
								<option value="">—</option
								>{#each SUPPORTED_CURRENCIES as currency (currency)}<option value={currency}
										>{currency}</option
									>{/each}
							</select>{#if issue?.fieldsToReview?.includes('currency')}<span
									role="alert"
									class="text-destructive block"
									>{ja ? '通貨を選択してください。' : 'Choose a currency.'}</span
								>{/if}</label
						>
						<label
							>{ja ? '請求周期' : 'Cycle'}<select
								required
								name={item.id + '-cycle'}
								bind:value={schedule.cycle}
							>
								<option value="">—</option>{#each BILLING_CYCLES as cycle (cycle)}<option
										value={cycle}>{cycles[cycle]}</option
									>{/each}
							</select>{#if issue?.fieldsToReview?.includes('cycle')}<span
									role="alert"
									class="text-destructive block"
									>{ja ? '請求周期を選択してください。' : 'Choose a cycle.'}</span
								>{/if}</label
						>
						<label
							>{ja ? '請求日' : 'Billing day'}<select
								required
								name={item.id + '-billingDay'}
								bind:value={schedule.day}
							>
								<option value="">—</option
								>{#each Array.from({ length: 31 }, (_, i) => i + 1) as day (day)}<option
										value={String(day)}>{day}{ja ? '日' : ''}</option
									>{/each}
								<option value="last_day">{ja ? '月末' : 'Last day of month'}</option>
							</select>{#if issue?.fieldsToReview?.includes('billingDay')}<span
									role="alert"
									class="text-destructive block"
									>{ja ? '請求日を選択してください。' : 'Choose a billing day.'}</span
								>{/if}</label
						>
						<label
							>{ja ? '次回請求予定日' : 'Next charge'}<input
								required
								type="date"
								min={today}
								name={item.id + '-nextBillingDate'}
								bind:value={schedule.date}
							/>{#if issue?.fieldsToReview?.includes('nextBillingDate')}<span
									role="alert"
									class="text-destructive block"
									>{ja
										? '今日以降で、直近の支払日より後の日を指定してください。'
										: 'Choose today or later, after the last payment.'}</span
								>{/if}</label
						>
						<label
							>{ja ? '初回支払日（任意）' : 'First payment (optional)'}<input
								type="date"
								name={item.id + '-firstPaymentDate'}
								value={item.firstPaymentDate ?? ''}
							/>{#if issue?.fieldsToReview?.includes('firstPaymentDate')}<span
									role="alert"
									class="text-destructive block"
									>{last
										? ja
											? '初回支払日は直近の支払日以前にしてください。'
											: 'First payment must not follow the last payment.'
										: ja
											? '初回支払日は次回請求予定日以前にしてください。'
											: 'First payment must not follow the next charge.'}</span
								>{/if}</label
						>
					</div>
					{#if schedule.day && schedule.date && !matchesBillingDay(schedule.date, schedule.day)}
						<p role="status" class="mt-3 text-sm">
							{ja
								? '最初の請求は入力した日付です。以降の請求に繰り返しルールを適用します。'
								: 'The first charge uses the date entered. Later charges follow the recurring rule.'}
						</p>
					{/if}
					{#if needsConfirmation}
						{#key JSON.stringify([schedule.cycle, schedule.day, schedule.date])}
							<label class="mt-4 flex items-center gap-2 text-sm"
								><input
									class="size-4"
									type="checkbox"
									required
									name={item.id + '-scheduleConfirmed'}
								/>{ja
									? '請求周期・請求日・次回請求予定日を確認しました'
									: 'I verified the cycle, billing day and next charge date'}{#if issue?.fieldsToReview?.includes('scheduleConfirmed')}<span
										role="alert"
										class="text-destructive block"
										>{ja ? '請求予定を確認してください。' : 'Verify the schedule.'}</span
									>{/if}</label
							>
						{/key}
					{/if}
					{#if issue?.fieldsToReview?.includes('lastPaymentDate')}
						<p role="alert" class="text-destructive text-sm">
							{ja
								? '直近の支払日が未来です。支払日を訂正して候補を作り直してください。'
								: 'Last payment is in the future. Prepare a corrected candidate.'}
						</p>
					{/if}
					{#if issue?.status === 'possible_duplicate'}
						<p role="alert" class="text-destructive mt-3 text-sm">
							{ja
								? '登録済みの契約または選択中の候補と重複しています。'
								: 'Matches an existing or selected subscription.'}
						</p>
					{/if}
				</fieldset>
			</section>
		{/each}
		{#if failed}<p role="alert">
				{ja
					? '承認できませんでした。再読み込みして状態を確認してください。'
					: 'Approval failed. Reload to check the current state.'}
			</p>{/if}
		<Button type="submit" disabled={pending || !ids.length}
			>{ja ? `${ids.length}件の登録を許可` : `Approve ${ids.length} for import`}</Button
		>
	</form>
{/if}

<style>
	fieldset input:not([type='checkbox']),
	select {
		display: block;
		width: 100%;
		min-width: 0;
		margin-top: 0.25rem;
		border: 1px solid var(--border);
		border-radius: 0.5rem;
		padding: 0.5rem;
		background: var(--background);
		font-size: 1rem;
	}
</style>
