<script lang="ts">
	import { payloadFromFormData, type SubscriptionPayload } from '$lib/offline/subscriptions';
	import { matchesBillingDay } from '@subtrack/domain/billing-dates';
	import { getLocalDateString, resolveTimeZone } from '@subtrack/domain/time-zone';
	import { base } from '$app/paths';
	import { defaults, fieldProxy, superForm } from 'sveltekit-superforms';
	import { zod4Client } from 'sveltekit-superforms/adapters';
	import { createSubscriptionSchema } from '@subtrack/schemas/formSchema';
	import { subscriptionFormCopy } from '@subtrack/domain/i18n-copy';
	import { fromAction } from 'svelte/attachments';
	import { untrack } from 'svelte';
	import { Field, Control, Label, Description, FieldErrors } from 'formsnap';
	import Button from '$lib/components/ui/button/button.svelte';
	import Input from '$lib/components/ui/input/input.svelte';
	import SubscriptionManagementItems from '$lib/components/subscriptions/SubscriptionManagementItems.svelte';
	import SubscriptionIcon from '$lib/components/subscriptions/SubscriptionIcon.svelte';
	import {
		formatNotifyDays,
		getCancellationMethodLabel,
		getCycleLabel,
		resolveLocale
	} from '$lib/locale';
	import {
		CANCELLATION_METHODS,
		DEFAULT_SUBSCRIPTION_CURRENCY,
		SUPPORTED_CURRENCIES
	} from '@subtrack/domain/constant';
	import { m } from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime';
	import type {
		subscriptionCategoryTable,
		subscriptionPaymentMethodTable
	} from '@subtrack/api/db-types';
	import { UserConfigContext } from '$lib/states/userConfig.svelte';
	import {
		defaultSubscriptionColor,
		getSubscriptionColorStyle,
		resolveSubscriptionColor,
		type SubscriptionColor
	} from '@subtrack/domain/subscription-colors';
	import { ChevronDown } from 'lucide-svelte';
	import {
		defaultSubscriptionIconType,
		defaultSubscriptionIconValue,
		resolveFaviconUrl,
		resolveSubscriptionIconType,
		resolveSubscriptionIconValue,
		subscriptionEmojiOptions,
		subscriptionPresetIconOptions,
		type SubscriptionIconType
	} from '@subtrack/domain/subscription-icons';

	type Category = typeof subscriptionCategoryTable.$inferSelect;
	type PaymentMethod = typeof subscriptionPaymentMethodTable.$inferSelect;
	type CreatedManagementItem =
		| { type: 'category'; item: Category }
		| { type: 'paymentMethod'; item: PaymentMethod };

	let {
		subscription,
		categories = [],
		paymentMethods = [],
		isPremium = false,
		isOnline = true,
		onServerResult,
		onOfflineSubmit,
		onClose,
		onManagementItemsChange,
		action = '?/update'
	} = $props<{
		subscription: any;
		categories?: Category[];
		paymentMethods?: PaymentMethod[];
		isPremium?: boolean;
		isOnline?: boolean;
		onOfflineSubmit?: (id: number, payload: SubscriptionPayload) => Promise<void>;
		onServerResult?: (subscriptions: any[]) => Promise<void>;
		onClose?: () => void;
		onManagementItemsChange?: (items: {
			categories: Category[];
			paymentMethods: PaymentMethod[];
		}) => void;
		action?: string;
	}>();
	const userConfig = UserConfigContext.get();
	const currentLocale = $derived(resolveLocale(getLocale()));
	const formCopy = $derived(subscriptionFormCopy[currentLocale]);
	const localizedSubscriptionSchema = untrack(() => createSubscriptionSchema(currentLocale));
	const cycleOptions = $derived([
		{ value: 'monthly', label: getCycleLabel('monthly', currentLocale) },
		{ value: 'quarterly', label: getCycleLabel('quarterly', currentLocale) },
		{ value: 'yearly', label: getCycleLabel('yearly', currentLocale) }
	]);
	const notifyOptions = $derived([0, 1, 3, 7]);
	const cancellationMethodOptions = $derived(
		CANCELLATION_METHODS.map((value) => ({
			value,
			label: getCancellationMethodLabel(value, currentLocale)
		}))
	);
	const iconFieldLabel = $derived(formCopy.fields.icon);
	const iconFieldDescription = $derived(formCopy.fields.iconDescription);
	const iconOptions = $derived(subscriptionEmojiOptions);
	const serviceUrlFieldLabel = $derived(formCopy.fields.officialWebsiteUrl);
	const serviceUrlFieldDescription = $derived(formCopy.fields.officialWebsiteDescription);
	const imageFieldLabel = $derived(formCopy.fields.uploadedImage);
	const imageFieldDescription = $derived(formCopy.fields.uploadedImageDescription);
	const presetIconOptions = $derived(
		subscriptionPresetIconOptions.map((option) => ({
			...option,
			label: option.label[currentLocale]
		}))
	);
	const recommendedPresetIconOptions = $derived(
		presetIconOptions.filter((option) =>
			['box', 'video', 'music', 'cloud', 'payment', 'shopping', 'game', 'work'].includes(
				option.value
			)
		)
	);
	const currencyFieldLabel = $derived(formCopy.fields.currency);
	const categoryFieldLabel = $derived(formCopy.fields.category);
	const paymentMethodFieldLabel = $derived(formCopy.fields.paymentMethod);
	const notSetLabel = $derived(formCopy.fields.notSet);
	const managementSummaryLabel = $derived(formCopy.fields.managementAddSummary);
	const managementSectionTitle = $derived(formCopy.fields.managementSection);
	const currencyOptions = $derived(SUPPORTED_CURRENCIES.map((currency) => ({ value: currency })));
	const categoryIcon = (key: string | null) => {
		const icons: Record<string, string> = {
			video: '🎬',
			music: '🎵',
			ai: '🤖',
			tools: '🔧',
			storage: '☁️',
			development: '💻',
			design: '🎨',
			business: '💼',
			shopping: '🛒'
		};
		return key ? (icons[key] ?? '📁') : '';
	};
	const isCategorySelected = (id: number | null) =>
		id === null ? !$categoryIdField : Number($categoryIdField) === id;
	const categoryChipClass = (selected: boolean) =>
		`inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border px-3 py-2 text-sm font-medium shadow-sm transition ${
			selected
				? 'border-primary bg-primary/10 text-primary ring-primary/20 ring-2'
				: 'border-border bg-background text-foreground hover:border-primary/50 hover:bg-muted/50'
		}`;

	const defaultNotifyDaysBefore = $derived(userConfig.current.defaultNotifyDaysBefore ?? 3);
	const defaultNotifyLabel = $derived(formatNotifyDays(defaultNotifyDaysBefore, currentLocale));
	let imageInput = $state<HTMLInputElement | null>(null);
	let isUploadingImage = $state(false);
	let imageUploadError = $state('');
	let isManagementOpen = $state(false);
	let lastManagementSubscriptionId: number | null = null;

	function getInitialData() {
		if (subscription) {
			return {
				text: subscription.serviceName ?? '',
				serviceTemplateId: subscription.serviceTemplateId ?? '',
				planName: subscription.planName ?? '',
				serviceUrl: subscription.serviceUrl ?? '',
				priceEditedByUser: subscription.priceEditedByUser ?? false,
				categoryId: subscription.categoryId ?? null,
				paymentMethodId: subscription.paymentMethodId ?? null,
				color: resolveSubscriptionColor(subscription.color, defaultSubscriptionColor),
				iconType: resolveSubscriptionIconType(subscription.iconType, defaultSubscriptionIconType),
				iconValue: resolveSubscriptionIconValue(
					subscription.iconValue,
					defaultSubscriptionIconValue
				),
				select: subscription.cycle ?? 'monthly',
				number: subscription.amount ?? 0,
				currency: subscription.currency ?? DEFAULT_SUBSCRIPTION_CURRENCY,
				datepicker: subscription.firstScheduledBillingDate,
				firstPaymentDate: subscription.firstPaymentDate ?? '',
				billingDay: String(subscription.billingDay ?? 'last_day'),
				notifyDaysBefore: subscription.notifyDaysBefore ?? 1,
				cancellationUrl: subscription.cancellationUrl ?? '',
				cancellationMethod: subscription.cancellationMethod ?? '',
				cancellationMemo: subscription.cancellationMemo ?? '',
				cancellationDeadlineMemo: subscription.cancellationDeadlineMemo ?? '',
				tagsinput: [] as string[]
			};
		}

		return {
			text: '',
			serviceTemplateId: '',
			planName: '',
			serviceUrl: '',
			priceEditedByUser: false,
			categoryId: null,
			paymentMethodId: null,
			color: defaultSubscriptionColor,
			iconType: defaultSubscriptionIconType,
			iconValue: defaultSubscriptionIconValue,
			select: 'monthly',
			number: 0,
			currency: DEFAULT_SUBSCRIPTION_CURRENCY,
			datepicker: '',
			notifyDaysBefore: 1,
			cancellationUrl: '',
			cancellationMethod: '',
			cancellationMemo: '',
			cancellationDeadlineMemo: '',
			tagsinput: [] as string[]
		};
	}

	const form = superForm(defaults(getInitialData(), zod4Client(localizedSubscriptionSchema)), {
		validators: zod4Client(localizedSubscriptionSchema)
	});

	const { enhance } = form;

	const textField = fieldProxy(form, 'text');
	const serviceTemplateIdField = fieldProxy(form, 'serviceTemplateId');
	const planNameField = fieldProxy(form, 'planName');
	const serviceUrlField = fieldProxy(form, 'serviceUrl');
	const priceEditedByUserField = fieldProxy(form, 'priceEditedByUser');
	const categoryIdField = fieldProxy(form, 'categoryId');
	const paymentMethodIdField = fieldProxy(form, 'paymentMethodId');
	const colorField = fieldProxy(form, 'color');
	const iconTypeField = fieldProxy(form, 'iconType');
	const iconValueField = fieldProxy(form, 'iconValue');
	const selectField = fieldProxy(form, 'select');
	const notifyDaysBeforeField = fieldProxy(form, 'notifyDaysBefore');
	const numberField = fieldProxy(form, 'number');
	const currencyField = fieldProxy(form, 'currency');
	const datepickerField = fieldProxy(form, 'datepicker');
	const firstPaymentDateField = fieldProxy(form, 'firstPaymentDate');
	const billingDayField = fieldProxy(form, 'billingDay');
	const usesFirstOccurrenceException = $derived(
		$datepickerField && !matchesBillingDay($datepickerField, $billingDayField ?? 'last_day')
	);

	const cancellationUrlField = fieldProxy(form, 'cancellationUrl');
	const cancellationMethodField = fieldProxy(form, 'cancellationMethod');
	const cancellationMemoField = fieldProxy(form, 'cancellationMemo');
	const cancellationDeadlineMemoField = fieldProxy(form, 'cancellationDeadlineMemo');

	const enhanceEvents = {
		onSubmit: async (input: Parameters<import('@sveltejs/kit').SubmitFunction>[0]) => {
			if (navigator.onLine || !onOfflineSubmit) return;
			input.cancel();
			const validated = localizedSubscriptionSchema.safeParse(
				Object.fromEntries(
					[...input.formData].map(([key, value]) => [
						key,
						key === 'number' || key === 'notifyDaysBefore' ? Number(value) : value
					])
				)
			);
			if (!validated.success) {
				await form.validateForm({ update: true });
				return;
			}
			await onOfflineSubmit(subscription.id, payloadFromFormData(input.formData));
			onClose?.();
		},
		onResult: async (event: any) => {
			const result = event?.result as { data?: { subscriptions?: unknown } } | undefined;
			const subscriptions = result?.data?.subscriptions;
			if (subscriptions && Array.isArray(subscriptions)) {
				await onServerResult?.(subscriptions);
				onClose?.();
			}
		}
	};

	const markPriceEdited = () => {
		if ($serviceTemplateIdField) {
			$priceEditedByUserField = true;
		}
	};

	const selectIcon = (iconType: SubscriptionIconType, iconValue: string) => {
		$iconTypeField = iconType;
		$iconValueField = iconValue;
	};

	const handleManagementItemCreated = (created: CreatedManagementItem) => {
		if (created.type === 'category') {
			$categoryIdField = created.item.id;
			return;
		}
		$paymentMethodIdField = created.item.id;
	};
	const serviceFaviconUrl = $derived(resolveFaviconUrl($serviceUrlField));
	const selectOfficialSiteIcon = () => {
		if (!serviceFaviconUrl) return;
		selectIcon('favicon', $serviceUrlField ?? '');
	};
	const hasUploadedImage = $derived($iconTypeField === 'image' && Boolean($iconValueField));

	const validateImageFile = (file: File) => {
		const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
		if (!allowedTypes.includes(file.type)) {
			return formCopy.notices.imageTypeInvalid;
		}
		if (file.size > 1024 * 1024) {
			return formCopy.notices.imageTooLarge;
		}
		return '';
	};

	const handleImageFileChange = async (event: Event) => {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		imageUploadError = '';
		if (!file || !subscription?.id) return;
		if (!isPremium) {
			imageUploadError = formCopy.notices.imageUploadPremium;
			input.value = '';
			return;
		}

		const validationError = validateImageFile(file);
		if (validationError) {
			imageUploadError = validationError;
			input.value = '';
			return;
		}

		const formData = new FormData();
		formData.set('image', file);
		isUploadingImage = true;
		try {
			const response = await fetch(`${base}/api/subscription-icons/${subscription.id}`, {
				method: 'POST',
				body: formData,
				headers: {
					accept: 'application/json'
				},
				credentials: 'same-origin'
			});
			const result = (await response.json()) as {
				iconType?: SubscriptionIconType;
				iconValue?: string;
				subscriptions?: unknown;
				error?: string;
			};
			if (!response.ok) {
				imageUploadError = result.error ?? formCopy.notices.imageUploadFailed;
				return;
			}

			if (result.iconType === 'image' && result.iconValue) {
				$iconTypeField = 'image';
				$iconValueField = result.iconValue;
			}
			if (Array.isArray(result.subscriptions)) {
				await onServerResult?.(result.subscriptions);
			}
		} catch (error) {
			console.error('Failed to upload subscription icon image', error);
			imageUploadError = formCopy.notices.imageUploadFailed;
		} finally {
			isUploadingImage = false;
			input.value = '';
		}
	};

	$effect(() => {
		if ($iconTypeField === 'favicon') {
			$iconValueField = $serviceUrlField ?? '';
		}
	});

	$effect(() => {
		const subscriptionId = subscription?.id ?? null;
		if (subscriptionId === lastManagementSubscriptionId) return;
		isManagementOpen = false;
		lastManagementSubscriptionId = subscriptionId;
	});
</script>

{#if subscription}
	<form
		method="post"
		{action}
		class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
		{@attach fromAction(enhance, () => enhanceEvents)}
	>
		<input type="hidden" name="id" value={subscription.id} />
		<input type="hidden" name="serviceTemplateId" value={$serviceTemplateIdField ?? ''} />
		<input type="hidden" name="planName" value={$planNameField ?? ''} />
		<input type="hidden" name="color" value={$colorField ?? defaultSubscriptionColor} />
		<input type="hidden" name="iconType" value={$iconTypeField ?? defaultSubscriptionIconType} />
		<input
			type="hidden"
			name="priceEditedByUser"
			value={$priceEditedByUserField ? 'true' : 'false'}
		/>

		<div class="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-4 py-4 sm:px-6">
			<Field {form} name="text">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium">{m.subscription_form_service_name_label()}</Label>
						<Input {...props} type="text" placeholder="Netflix" bind:value={$textField} />
					{/snippet}
				</Control>
				<FieldErrors class="text-destructive text-sm" />
			</Field>

			<section class="min-w-0 space-y-4 rounded-lg border p-3 sm:p-4">
				<div>
					<h3 class="text-sm font-semibold">{managementSectionTitle}</h3>
				</div>

				<div class="grid min-w-0 gap-3 sm:grid-cols-2">
					<div class="min-w-0 space-y-2">
						<Field {form} name="categoryId">
							<Control>
								{#snippet children({ props })}
									<Label class="font-medium">{categoryFieldLabel}</Label>
									<input {...props} type="hidden" value={$categoryIdField ?? ''} />
									<div
										class="flex min-w-0 flex-wrap gap-2"
										role="radiogroup"
										aria-label={categoryFieldLabel}
									>
										<button
											type="button"
											class={categoryChipClass(isCategorySelected(null))}
											aria-pressed={isCategorySelected(null)}
											onclick={() => ($categoryIdField = null)}
										>
											{notSetLabel}
										</button>
										{#each categories as category (category.id)}
											<button
												type="button"
												class={categoryChipClass(isCategorySelected(category.id))}
												aria-pressed={isCategorySelected(category.id)}
												onclick={() => ($categoryIdField = category.id)}
											>
												{#if category.key}
													<span class="text-base leading-none" aria-hidden="true">
														{categoryIcon(category.key)}
													</span>
												{:else}
													<span
														class="size-2.5 shrink-0 rounded-full"
														style:background-color={getSubscriptionColorStyle(
															category.color as SubscriptionColor
														)}
													></span>
												{/if}
												<span class="min-w-0 truncate">{category.name}</span>
											</button>
										{/each}
									</div>
								{/snippet}
							</Control>
							<FieldErrors class="text-destructive text-sm" />
						</Field>
					</div>

					<div class="min-w-0 space-y-2">
						<Field {form} name="paymentMethodId">
							<Control>
								{#snippet children({ props })}
									<Label class="font-medium">{paymentMethodFieldLabel}</Label>
									<select
										{...props}
										class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background flex h-10 w-full rounded-md border px-3 text-sm shadow-sm transition"
										bind:value={$paymentMethodIdField}
									>
										<option value="">{notSetLabel}</option>
										{#each paymentMethods as paymentMethod (paymentMethod.id)}
											<option value={paymentMethod.id}>{paymentMethod.name}</option>
										{/each}
									</select>
								{/snippet}
							</Control>
							<FieldErrors class="text-destructive text-sm" />
						</Field>
					</div>
				</div>

				<details bind:open={isManagementOpen} class="min-w-0 border-t pt-3">
					<summary
						class="text-primary flex min-w-0 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold"
					>
						<span class="min-w-0">{managementSummaryLabel}</span>
						<ChevronDown
							class={`size-4 shrink-0 transition-transform ${isManagementOpen ? 'rotate-180' : ''}`}
						/>
					</summary>
					<div class="mt-3">
						<SubscriptionManagementItems
							{categories}
							{paymentMethods}
							{isPremium}
							{isOnline}
							compact
							mode="add"
							onItemsChange={onManagementItemsChange}
							onItemCreated={handleManagementItemCreated}
						/>
					</div>
				</details>
			</section>

			<details class="min-w-0 rounded-lg border p-3 sm:p-4">
				<summary
					class="flex min-w-0 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium"
				>
					<span class="min-w-0">{iconFieldLabel}</span>
					<span class="ml-auto flex min-w-0 shrink-0 items-center gap-3">
						<span
							class="border-border bg-muted/50 flex size-9 items-center justify-center rounded-md border"
						>
							<SubscriptionIcon
								iconType={$iconTypeField}
								iconValue={$iconValueField}
								subscriptionId={subscription.id}
								class="size-5"
							/>
						</span>
						<span class="text-primary text-xs font-medium">
							{formCopy.actions.change}
						</span>
					</span>
				</summary>
				<div class="mt-4 min-w-0 space-y-4">
					<Field {form} name="iconValue">
						<Control>
							{#snippet children({ props })}
								<input {...props} type="hidden" bind:value={$iconValueField} />
								<div class="space-y-3">
									<div class="space-y-2">
										<p class="text-muted-foreground text-xs">
											{formCopy.actions.recommended}
										</p>
										<div class="flex flex-wrap gap-2" role="radiogroup" aria-label={iconFieldLabel}>
											{#each recommendedPresetIconOptions as icon (icon.value)}
												<button
													type="button"
													onclick={() => selectIcon('preset', icon.value)}
													class="border-border bg-background hover:bg-muted/60 flex size-11 items-center justify-center rounded-md border transition-colors {$iconTypeField ===
														'preset' && icon.value === $iconValueField
														? 'border-primary bg-primary/10 outline-primary outline outline-2 outline-offset-2'
														: ''}"
													role="radio"
													aria-checked={$iconTypeField === 'preset' &&
														icon.value === $iconValueField}
													aria-label={icon.label}
													title={icon.label}
												>
													<SubscriptionIcon
														iconType="preset"
														iconValue={icon.value}
														class="size-5"
													/>
												</button>
											{/each}
										</div>
									</div>
									<div class="space-y-2">
										<p class="text-muted-foreground text-xs">
											{formCopy.actions.emoji}
										</p>
										<div class="flex flex-wrap gap-2" role="radiogroup" aria-label={iconFieldLabel}>
											{#each iconOptions as icon (icon)}
												<button
													type="button"
													onclick={() => selectIcon('emoji', icon)}
													class="border-border bg-background hover:bg-muted/60 flex size-11 items-center justify-center rounded-md border text-xl transition-colors {$iconTypeField ===
														'emoji' && icon === $iconValueField
														? 'border-primary bg-primary/10 outline-primary outline outline-2 outline-offset-2'
														: ''}"
													role="radio"
													aria-checked={$iconTypeField === 'emoji' && icon === $iconValueField}
													aria-label={icon}
													title={icon}
												>
													{icon}
												</button>
											{/each}
										</div>
									</div>
									<div class="space-y-2">
										<p class="text-muted-foreground text-xs">
											{formCopy.actions.getFromOfficialWebsite}
										</p>
										<Field {form} name="serviceUrl">
											<Control>
												{#snippet children({ props })}
													<Label class="sr-only">{serviceUrlFieldLabel}</Label>
													<div class="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
														<Input
															{...props}
															type="url"
															inputmode="url"
															placeholder="https://www.netflix.com/"
															bind:value={$serviceUrlField}
														/>
														<Button
															type="button"
															variant="outline"
															class="w-full text-center whitespace-normal sm:w-auto sm:whitespace-nowrap"
															disabled={!serviceFaviconUrl}
															onclick={selectOfficialSiteIcon}
														>
															{formCopy.actions.useThisUrl}
														</Button>
													</div>
													<Description class="text-muted-foreground text-xs">
														{serviceUrlFieldDescription}
													</Description>
												{/snippet}
											</Control>
											<FieldErrors class="text-destructive text-sm" />
										</Field>
									</div>
									<div class="space-y-2">
										<p class="text-muted-foreground text-xs">{imageFieldLabel}</p>
										<div class="flex flex-wrap items-center gap-2">
											<button
												type="button"
												onclick={() =>
													$iconValueField ? selectIcon('image', $iconValueField) : undefined}
												disabled={!hasUploadedImage}
												class="border-border bg-background hover:bg-muted/60 flex size-11 items-center justify-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-50 {$iconTypeField ===
												'image'
													? 'border-primary bg-primary/10 outline-primary outline outline-2 outline-offset-2'
													: ''}"
												role="radio"
												aria-checked={$iconTypeField === 'image'}
												aria-label={imageFieldLabel}
												title={imageFieldLabel}
											>
												{#if hasUploadedImage}
													<SubscriptionIcon
														iconType="image"
														iconValue={$iconValueField}
														subscriptionId={subscription.id}
														class="size-8 rounded-sm object-cover"
													/>
												{:else}
													<span class="text-muted-foreground text-xs">IMG</span>
												{/if}
											</button>
											{#if isPremium}
												<input
													bind:this={imageInput}
													type="file"
													accept="image/png,image/jpeg,image/webp"
													class="hidden"
													onchange={handleImageFileChange}
												/>
												<Button
													type="button"
													variant="outline"
													size="sm"
													disabled={isUploadingImage}
													onclick={() => imageInput?.click()}
												>
													{#if isUploadingImage}
														{formCopy.actions.uploading}
													{:else if hasUploadedImage}
														{formCopy.actions.replaceImage}
													{:else}
														{formCopy.actions.uploadImage}
													{/if}
												</Button>
											{/if}
										</div>
										<Description class="text-muted-foreground text-xs"
											>{imageFieldDescription}</Description
										>
										{#if !isPremium}
											<p class="text-muted-foreground text-xs">
												{formCopy.notices.imageUploadPremium}
											</p>
										{/if}
										{#if imageUploadError}
											<p class="text-destructive text-xs" aria-live="polite">{imageUploadError}</p>
										{/if}
									</div>
								</div>
								<Description class="text-muted-foreground text-xs"
									>{iconFieldDescription}</Description
								>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>
				</div>
			</details>

			<Field {form} name="select">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium">{m.subscription_form_cycle_label()}</Label>
						<select
							{...props}
							class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background flex h-10 w-full rounded-md border px-3 text-sm shadow-sm transition"
							bind:value={$selectField}
						>
							<option value="" disabled>{m.subscription_form_cycle_placeholder()}</option>
							{#each cycleOptions as option (option.value)}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
					{/snippet}
				</Control>
				<FieldErrors class="text-destructive text-sm" />
			</Field>

			<Field {form} name="notifyDaysBefore">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium">{m.subscription_form_custom_notify_label()}</Label>
						<select
							{...props}
							class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background flex h-10 w-full rounded-md border px-3 text-sm shadow-sm transition"
							bind:value={$notifyDaysBeforeField}
						>
							{#each notifyOptions as days (days)}
								<option value={days}>{formatNotifyDays(days, currentLocale)}</option>
							{/each}
						</select>
					{/snippet}
				</Control>
				<Description class="text-muted-foreground text-sm">
					{m.subscription_form_custom_notify_description({ label: defaultNotifyLabel })}
				</Description>
				<FieldErrors class="text-destructive text-sm" />
			</Field>

			<div class="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
				<div class="min-w-0 space-y-2">
					<Field {form} name="number">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">{m.subscription_form_amount_label()}</Label>
								<Input
									{...props}
									type="number"
									min="0"
									step="0.01"
									inputmode="decimal"
									placeholder="1000"
									oninput={markPriceEdited}
									bind:value={$numberField}
								/>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>
				</div>

				<div class="min-w-0 space-y-2">
					<Field {form} name="currency">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">{currencyFieldLabel}</Label>
								<select
									{...props}
									class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background flex h-10 w-full rounded-md border px-3 text-sm shadow-sm transition"
									bind:value={$currencyField}
								>
									{#each currencyOptions as option (option.value)}
										<option value={option.value}>{option.value}</option>
									{/each}
								</select>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>
				</div>
			</div>

			<Field {form} name="datepicker">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium"
							>{currentLocale === 'ja' ? '最初の請求予定日' : 'First scheduled billing date'}</Label
						>
						<Input {...props} type="date" bind:value={$datepickerField} />
					{/snippet}
				</Control>
				<FieldErrors class="text-destructive text-sm" />
			</Field>
			{#if $datepickerField && $datepickerField !== subscription.firstScheduledBillingDate && $datepickerField < getLocalDateString(new Date(), resolveTimeZone(userConfig.current.timeZone))}
				<p role="status">
					{currentLocale === 'ja'
						? 'この請求日は過ぎています。日付を確認してください。保存すると、現在以降の請求予定をこの日から計算します。'
						: 'This billing date has passed. Check the date. Saving uses it to calculate upcoming charges.'}
				</p>
			{/if}
			<Field {form} name="billingDay">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium"
							>{currentLocale === 'ja' ? '以降の請求日' : 'Recurring billing day'}</Label
						>
						<select
							{...props}
							bind:value={$billingDayField}
							class="bg-background block w-full rounded-md border px-3 py-2"
						>
							<option value="last_day"
								>{currentLocale === 'ja' ? '対象月の末日' : 'Last day of the billing month'}</option
							>
							{#each Array.from({ length: 31 }, (_, i) => i + 1) as day (day)}
								<option value={String(day)}
									>{currentLocale === 'ja' ? `${day}日` : `Day ${day}`}</option
								>
							{/each}
						</select>
						<Description class="text-muted-foreground text-xs"
							>{currentLocale === 'ja'
								? '指定日がない月は末日になります。'
								: 'Shorter months use their last day.'}</Description
						>
					{/snippet}
				</Control>
				<FieldErrors class="text-destructive text-sm" />
			</Field>
			{#if usesFirstOccurrenceException}
				<p role="status">
					{currentLocale === 'ja'
						? '最初の請求は入力した日付です。以降の請求に繰り返しルールを適用します。'
						: 'The first charge uses the date entered. Later charges follow the recurring rule.'}
				</p>
			{/if}
			<Field {form} name="firstPaymentDate">
				<Control>
					{#snippet children({ props })}
						<Label class="font-medium"
							>{currentLocale === 'ja'
								? '初回支払日（任意）'
								: 'First payment date (optional)'}</Label
						>
						<Input {...props} type="date" bind:value={$firstPaymentDateField} />
					{/snippet}
				</Control>
				<FieldErrors class="text-destructive text-sm" />
			</Field>

			<details class="min-w-0 rounded-lg border p-3 sm:p-4">
				<summary class="cursor-pointer text-sm font-semibold">
					{m.subscription_form_cancellation_summary()}
				</summary>
				<p class="text-muted-foreground mt-2 text-xs">
					{m.subscription_form_cancellation_description()}
				</p>
				<div class="mt-4 min-w-0 space-y-4">
					<Field {form} name="cancellationUrl">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">{m.subscription_form_cancellation_url_label()}</Label>
								<Input
									{...props}
									type="url"
									inputmode="url"
									placeholder={m.subscription_form_cancellation_url_placeholder()}
									bind:value={$cancellationUrlField}
								/>
								<Description class="text-muted-foreground text-xs">
									{m.subscription_form_cancellation_url_description()}
								</Description>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>

					<Field {form} name="cancellationMethod">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">{m.subscription_form_cancellation_method_label()}</Label>
								<select
									{...props}
									class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background flex h-10 w-full rounded-md border px-3 text-sm shadow-sm transition"
									bind:value={$cancellationMethodField}
								>
									<option value="">{m.subscription_form_cancellation_method_placeholder()}</option>
									{#each cancellationMethodOptions as option (option.value)}
										<option value={option.value}>{option.label}</option>
									{/each}
								</select>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>

					<Field {form} name="cancellationMemo">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">{m.subscription_form_cancellation_memo_label()}</Label>
								<textarea
									{...props}
									class="border-input focus-visible:ring-ring focus-visible:border-ring bg-background min-h-24 w-full rounded-md border px-3 py-2 text-sm shadow-sm transition outline-none focus-visible:ring-[3px]"
									placeholder={m.subscription_form_cancellation_memo_placeholder()}
									bind:value={$cancellationMemoField}
								></textarea>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>

					<Field {form} name="cancellationDeadlineMemo">
						<Control>
							{#snippet children({ props })}
								<Label class="font-medium">
									{m.subscription_form_cancellation_deadline_memo_label()}
								</Label>
								<Input
									{...props}
									type="text"
									placeholder={m.subscription_form_cancellation_deadline_memo_placeholder()}
									bind:value={$cancellationDeadlineMemoField}
								/>
							{/snippet}
						</Control>
						<FieldErrors class="text-destructive text-sm" />
					</Field>
				</div>
			</details>
		</div>

		<div class="bg-background shrink-0 border-t p-4 sm:px-6">
			<Button type="submit" class="h-12 w-full text-base sm:h-10 sm:text-sm"
				>{m.common_update()}</Button
			>
		</div>
	</form>
{:else}
	<div class="text-muted-foreground px-4 py-4 text-sm sm:px-6">
		{m.subscription_select_to_edit()}
	</div>
{/if}
