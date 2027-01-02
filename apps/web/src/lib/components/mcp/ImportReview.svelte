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
	import {
		reviewPaymentDates,
		needsScheduleConfirmation
	} from '@subtrack/domain/subscription-import';
	import {
		hasAtMostTwoDecimalPlaces,
		maxSubscriptionAmount
	} from '@subtrack/domain/subscription-amount';
	import { tick, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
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
	const drafts = $state(
		untrack(() =>
			candidates.map((item) => ({
				open: true,
				edited: false,
				name: item.serviceName,
				plan: item.planName ?? '',
				amount: item.amount ?? undefined,
				currency: item.currency ?? '',
				first: item.firstPaymentDate ?? '',
				confirmed: false,
				cycle: item.cycle ?? '',
				day: String(item.billingDay ?? ''),
				date: item.nextBillingDate ?? ''
			}))
		)
	);
	let ids = $state<number[]>([]);
	let pending = $state(false);
	let approved = $state(false);
	let checkingResults = $state(false);
	let resultsFailed = $state(false);
	async function checkResults(event: MouseEvent) {
		if (checkingResults) return;
		const focused = document.activeElement === event.currentTarget;
		checkingResults = true;
		resultsFailed = false;
		try {
			await invalidateAll();
			await tick();
			if (focused && document.activeElement === document.body)
				document.getElementById('mcp-import-results-heading')?.focus();
		} catch {
			resultsFailed = true;
		} finally {
			checkingResults = false;
		}
	}
	let failure = $state<number | null>(null);
	const needsReload = $derived(failure !== null && failure !== 400 && failure !== 413);
	let issues = $state<{ id: number; status: string; fieldsToReview?: string[] }[]>([]);
	const cycles = $derived({
		monthly: ja ? '毎月' : 'Monthly',
		quarterly: ja ? '3か月ごと' : 'Quarterly',
		yearly: ja ? '毎年' : 'Yearly'
	});

	const states = $derived(
		candidates.map((item, index) => {
			const draft = drafts[index];
			const issue = issues.find((row) => row.id === item.id);
			if (issue?.status === 'possible_duplicate') return 'duplicate';
			if (issue || (!draft.edited && item.fieldsToReview.length)) return 'review';
			const { input } = readCandidate(item, index);
			if (
				!input.serviceName ||
				input.amount == null ||
				input.amount < 0 ||
				input.amount > maxSubscriptionAmount ||
				!hasAtMostTwoDecimalPlaces(input.amount) ||
				!input.currency ||
				!input.cycle ||
				!input.billingDay ||
				!input.nextBillingDate ||
				reviewPaymentDates({ ...input, lastPaymentDate: item.lastPaymentDate }, today).length ||
				(needsScheduleConfirmation(item) && !draft.confirmed)
			)
				return 'review';
			return 'ready';
		})
	);
	const reviewCount = $derived(states.filter((state) => state !== 'ready').length);

	function edit(index: number, ...fields: string[]) {
		drafts[index].edited = true;
		if (fields.some((field) => ['cycle', 'billingDay', 'nextBillingDate'].includes(field))) {
			drafts[index].confirmed = false;
		}
		const issue = issues.find((row) => row.id === candidates[index].id);
		if (!issue) return;
		if (issue.status === 'possible_duplicate') {
			if (!fields.includes('serviceName') && !fields.includes('planName')) return;
		} else {
			issue.fieldsToReview = issue.fieldsToReview?.filter((field) => !fields.includes(field));
			if (issue.fieldsToReview?.length) return;
		}
		issues = issues.filter((row) => row.id !== issue.id);
	}

	function readCandidate(item: Candidate, index: number) {
		const draft = drafts[index];
		return {
			id: item.id,
			...(draft.confirmed ? { scheduleConfirmed: true } : {}),
			input: {
				serviceName: draft.name.trim(),
				planName: draft.plan.trim() || null,
				amount: draft.amount ?? null,
				currency: draft.currency,
				cycle: draft.cycle,
				firstPaymentDate: draft.first || null,
				nextBillingDate: draft.date,
				billingDay: draft.day === 'last_day' ? ('last_day' as const) : Number(draft.day)
			}
		};
	}

	async function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		if (pending || needsReload || !ids.length) return;
		const form = event.currentTarget;
		// Expose a collapsed invalid field before native validation tries to focus it.
		const invalid = form.querySelector('input:invalid, select:invalid');
		const details = invalid?.closest('details');
		if (details) details.open = true;
		if (!form.reportValidity()) return;
		const selected = candidates.flatMap((item, index) =>
			ids.includes(item.id) ? [readCandidate(item, index)] : []
		);
		failure = null;
		pending = true;
		issues = [];
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				signal: AbortSignal.timeout(15000),
				redirect: 'error',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ candidates: selected })
			});
			if (response.status === 422) {
				issues = ((await response.json()) as { issues: typeof issues }).issues;
				candidates.forEach((item, index) => {
					if (issues.some((issue) => issue.id === item.id)) drafts[index].open = true;
				});
				await tick();
				form.querySelector<HTMLElement>('[role="alert"]')?.scrollIntoView({ block: 'center' });
				return;
			}
			if (response.status !== 204) {
				failure = response.status;
				return;
			}
			approved = true;
		} catch {
			failure = 0;
		} finally {
			pending = false;
		}
	}
</script>

{#if approved}
	<p role="status">
		{ja
			? '選択した候補を承認しました。登録はChatGPTに戻って実行してください。実行後はこのページで結果を確認できます。'
			: 'Approved. Return to ChatGPT to run the import, then check the results on this page.'}
	</p>
	<button
		type="button"
		class="min-h-11 underline"
		aria-disabled={checkingResults}
		aria-busy={checkingResults}
		onclick={checkResults}>{ja ? '登録結果を確認' : 'Check results'}</button
	>
	{#if resultsFailed}
		<p role="alert">
			{ja
				? '結果を確認できませんでした。もう一度お試しください。'
				: 'Could not check results. Try again.'}
		</p>
	{/if}
{:else}
	<p>
		{ja
			? '登録する候補を選び、内容を確認・修正してください。リンクは作成から15分間有効です。'
			: 'Select candidates to review and edit. The link expires 15 minutes after preparation.'}
	</p>
	<form novalidate onsubmit={submit} class="space-y-3">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<span class="text-sm font-medium" aria-live="polite">
				{ja
					? `候補 ${candidates.length}件 · 要確認 ${reviewCount}件`
					: `${candidates.length} candidates · ${reviewCount} to review`}
			</span>
			<div class="flex gap-1">
				<Button
					variant="outline"
					size="sm"
					disabled={pending || ids.length === candidates.length}
					onclick={() => (ids = candidates.map((item) => item.id))}
					>{ja ? '全選択' : 'Select all'}</Button
				>
				<Button
					variant="ghost"
					size="sm"
					disabled={pending || !ids.length}
					onclick={() => (ids = [])}>{ja ? '全解除' : 'Clear all'}</Button
				>
			</div>
		</div>
		{#each candidates as item, index (item.id)}
			{@const schedule = drafts[index]}
			{@const selected = ids.includes(item.id)}
			{@const last = item.lastPaymentDate}
			{@const needsConfirmation = needsScheduleConfirmation(item)}
			{@const estimate = selected
				? suggestBilling(last, today, schedule.cycle, schedule.day)
				: null}
			{@const issue = issues.find((row) => row.id === item.id)}
			<section class="min-w-0 rounded-xl border p-3 sm:p-4 {selected ? 'border-primary/50' : ''}">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<label class="flex min-h-10 min-w-0 flex-1 items-center gap-3 font-medium">
						<input
							type="checkbox"
							bind:group={ids}
							value={item.id}
							disabled={pending}
							class="size-5 shrink-0"
						/>
						<span class="min-w-0 break-words"
							>{schedule.name.trim() || item.serviceName}{schedule.plan
								? ' · ' + schedule.plan
								: ''}</span
						>
					</label>
					{#if states[index] === 'duplicate'}
						<span
							class="bg-destructive/10 text-destructive rounded-full px-2 py-1 text-xs font-medium"
							>{ja ? '重複の可能性' : 'Possible duplicate'}</span
						>
					{:else if states[index] === 'review'}
						<span
							class="rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
							>{ja ? '要確認' : 'Needs review'}</span
						>
					{:else}
						<span
							class="rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
							>{ja ? '登録可能' : 'Ready'}</span
						>
					{/if}
				</div>
				<p class="text-muted-foreground ml-8 text-sm break-words">
					{`${schedule.amount ?? '—'} ${schedule.currency}`} · {cycles[
						schedule.cycle as keyof typeof cycles
					] ?? '—'} · {schedule.date || '—'}
				</p>
				{#if selected}
					<details bind:open={schedule.open} class="mt-2">
						<summary class="cursor-pointer py-2 text-sm font-medium"
							>{ja ? '契約の詳細' : 'Subscription details'}</summary
						>
						<fieldset class="min-w-0 pt-2" disabled={pending}>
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
													if (!schedule.day) edit(index, 'billingDay');
													if (!schedule.date) edit(index, 'nextBillingDate');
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
										oninput={() => edit(index, 'serviceName')}
										bind:value={schedule.name}
									/></label
								>
								<label
									>{ja ? 'プラン名（任意）' : 'Plan (optional)'}<input
										maxlength="120"
										name={item.id + '-planName'}
										oninput={() => edit(index, 'planName')}
										bind:value={schedule.plan}
									/></label
								>
								<label
									>{ja ? '料金' : 'Amount'}<input
										required
										type="number"
										min="0"
										max={maxSubscriptionAmount}
										step="0.01"
										name={item.id + '-amount'}
										oninput={() => edit(index, 'amount')}
										bind:value={schedule.amount}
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
										oninput={() => edit(index, 'currency')}
										bind:value={schedule.currency}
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
										oninput={() => edit(index, 'cycle')}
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
										oninput={() => edit(index, 'billingDay')}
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
										oninput={() => edit(index, 'nextBillingDate')}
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
										oninput={() => edit(index, 'firstPaymentDate')}
										bind:value={schedule.first}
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
								<label class="mt-4 flex items-center gap-2 text-sm"
									><input
										class="size-4"
										type="checkbox"
										required
										name={item.id + '-scheduleConfirmed'}
										oninput={() => edit(index, 'scheduleConfirmed')}
										bind:checked={schedule.confirmed}
									/>{ja
										? '請求周期・請求日・次回請求予定日を確認しました'
										: 'I verified the cycle, billing day and next charge date'}{#if issue?.fieldsToReview?.includes('scheduleConfirmed')}<span
											role="alert"
											class="text-destructive block"
											>{ja ? '請求予定を確認してください。' : 'Verify the schedule.'}</span
										>{/if}</label
								>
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
										? '登録済みの契約または選択中の候補と重複しています。解約済みの契約も確認し、同じ契約なら再開してください。'
										: 'Matches an existing or selected subscription. Check canceled subscriptions and reactivate a match.'}
								</p>
							{/if}
						</fieldset>
					</details>
				{/if}
			</section>
		{/each}
		<div
			class="bg-background sticky bottom-0 z-10 space-y-2 border-t pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
		>
			{#if failure !== null}
				<p role="alert" class="text-destructive text-sm">
					{#if failure === 400 || failure === 413}
						{ja
							? '入力内容や文字数を確認し、修正してからもう一度承認してください。'
							: 'Check the values and text length, then edit and approve again.'}
					{:else if failure === 409}
						{ja
							? '別の画面で承認されたか、リンクの状態が変わりました。再読み込みして確認してください。'
							: 'Approval status changed. Reload to check before continuing.'}
					{:else if failure === 401}
						{ja
							? '再読み込みして、連携したアカウントでログインしてください。'
							: 'Reload and sign in with the connected account.'}
					{:else if failure === 404}
						{ja
							? 'リンクは利用できません。ChatGPTの結果と、利用できる場合はサブスク一覧を確認し、未登録の候補だけを準備し直してください。'
							: 'Link unavailable. Check ChatGPT and your subscription list, if available. Prepare only the missing candidates.'}
					{:else}
						{ja
							? '承認結果を確認できません。再送せず、しばらくしてから再読み込みしてください。'
							: 'Approval status unknown. Reload later to check before resubmitting.'}
					{/if}
				</p>
				{#if needsReload}<Button
						type="button"
						variant="outline"
						onclick={() => window.location.reload()}>{ja ? '再読み込み' : 'Reload'}</Button
					>{/if}
			{/if}
			{#if ids.length && ids.length < candidates.length}
				<p class="text-muted-foreground text-sm">
					{ja
						? `承認すると、未選択の${candidates.length - ids.length}件は破棄されます。`
						: 'Approval discards unselected candidates.'}
				</p>
			{/if}
			<Button type="submit" class="h-11 w-full" disabled={pending || needsReload || !ids.length}>
				{ja ? `${ids.length}件の登録を許可` : `Approve ${ids.length} for import`}
			</Button>
		</div>
	</form>
{/if}

<style>
	input,
	select {
		scroll-margin-bottom: 9rem;
	}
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
