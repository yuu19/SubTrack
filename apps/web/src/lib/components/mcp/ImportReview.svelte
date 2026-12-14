<script module lang="ts">
	export type Candidate = {
		id: number;
		serviceName: string;
		planName?: string | null;
		amount?: number | null;
		currency?: string | null;
		cycle?: string | null;
		firstPaymentDate?: string | null;
		nextBillingDate?: string | null;
		billingDay?: number | 'last_day' | null;
	};
</script>

<script lang="ts">
	import { BILLING_CYCLES } from '@subtrack/domain/billing-dates';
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
	let ids = $state<number[]>([]);
	let pending = $state(false);
	let approved = $state(false);
	let failed = $state(false);
	let issues = $state<{ id: number; status: string }[]>([]);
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
		{#each candidates as item (item.id)}
			{@const selected = ids.includes(item.id)}
			{@const issue = issues.find((row) => row.id === item.id)}
			{@const incomplete =
				item.amount == null ||
				!item.currency ||
				!item.cycle ||
				!item.billingDay ||
				!item.nextBillingDate ||
				item.nextBillingDate < today ||
				(item.firstPaymentDate && item.firstPaymentDate > item.nextBillingDate)}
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
						{#if incomplete}<span class="block font-medium">{ja ? '要確認' : 'Needs review'}</span
							>{/if}
					</p>
				{/if}
				<fieldset hidden={!selected} disabled={!selected || pending}>
					<legend class="sr-only">{item.serviceName}</legend>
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
							/></label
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
							</select></label
						>
						<label
							>{ja ? '請求周期' : 'Cycle'}<select
								required
								name={item.id + '-cycle'}
								value={item.cycle ?? ''}
							>
								<option value="">—</option>{#each BILLING_CYCLES as cycle (cycle)}<option
										value={cycle}>{cycles[cycle]}</option
									>{/each}
							</select></label
						>
						<label
							>{ja ? '請求日' : 'Billing day'}<select
								required
								name={item.id + '-billingDay'}
								value={String(item.billingDay ?? '')}
							>
								<option value="">—</option
								>{#each Array.from({ length: 31 }, (_, i) => i + 1) as day (day)}<option
										value={String(day)}>{day}{ja ? '日' : ''}</option
									>{/each}
								<option value="last_day">{ja ? '月末' : 'Last day of month'}</option>
							</select></label
						>
						<label
							>{ja ? '次回請求予定日' : 'Next charge'}<input
								required
								type="date"
								min={today}
								name={item.id + '-nextBillingDate'}
								value={item.nextBillingDate ?? ''}
							/></label
						>
						<label
							>{ja ? '初回支払日（任意）' : 'First payment (optional)'}<input
								type="date"
								name={item.id + '-firstPaymentDate'}
								value={item.firstPaymentDate ?? ''}
							/></label
						>
					</div>
					{#if issue}
						<p role="alert" class="text-destructive mt-3 text-sm">
							{issue.status === 'possible_duplicate'
								? ja
									? '登録済みの契約または選択中の候補と重複しています。'
									: 'Matches an existing or selected subscription.'
								: ja
									? '金額と請求日、初回支払日を確認してください。'
									: 'Check the amount, billing date and first payment date.'}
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
	fieldset input,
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
