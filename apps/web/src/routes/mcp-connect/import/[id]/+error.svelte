<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>
<main class="mx-auto mt-10 max-w-lg space-y-4 px-5">
	<h1 class="text-xl font-semibold">SubTrack · {page.status}</h1>
	<p role="alert">{page.error?.message}</p>
</main>
