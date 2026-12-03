<script lang="ts">
	import Button from '../ui/button/button.svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import { buttonVariants } from '../ui/button';
	import Input from '../ui/input/input.svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4 } from 'sveltekit-superforms/adapters';
	import { updateNameSchema } from '@subtrack/schemas/formSchema';
	import { Loader2 } from 'lucide-svelte';
	import * as Form from '$lib/components/ui/form';
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';
	import { authClient } from '$lib/auth-client';
	import { m } from '$lib/paraglide/messages.js';

	let modalState = $state(false);
	const form = superForm(defaults(page.data.user, zod4(updateNameSchema)), {
		SPA: true,
		validators: zod4(updateNameSchema),
		dataType: 'json',
		onUpdate: async ({ form }) => {
			if (form.valid) {
				const { name } = form.data;

				const { error } = await authClient.updateUser(
					{
						name
					},
					{
						onSuccess(ctx) {
							toast.success(m.update_name_success());
							modalState = false;
						}
					}
				);

				if (error) {
					if (error.message) {
						toast.error(error.message);
					} else {
						toast.error(error.statusText);
					}
				}
			}
		}
	});

	const { form: formData, enhance, delayed } = form;
</script>

<Dialog.Root bind:open={modalState}>
	<Dialog.Trigger class={buttonVariants({ variant: 'link' })}>{page.data.user?.name}</Dialog.Trigger
	>
	<Dialog.Content class="w-full p-3 sm:p-5">
		<Dialog.Header class="mt-10">
			<Dialog.Title class="font-display text-lg sm:text-xl md:text-3xl  "
				>{m.update_name_title()}</Dialog.Title
			>
		</Dialog.Header>

		<form class="mt-5 flex flex-col gap-5" method="post" use:enhance>
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>{m.update_name_label()}</Form.Label>

						<Input {...props} bind:value={$formData.name} />
					{/snippet}
				</Form.Control>

				<Form.FieldErrors />
			</Form.Field>
			<div class="flex flex-col items-center justify-between gap-2 sm:flex-row sm:gap-3">
				<Button type="submit" class="h-12 w-full font-medium  ">
					{#if $delayed}
						<Loader2 class="size-6 animate-spin " />
					{:else}
						{m.update_name_submit()}
					{/if}
				</Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
