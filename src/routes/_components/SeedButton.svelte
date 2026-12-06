<script lang="ts">
	import { svexMutation } from '#lib';
	import { api } from '../../convex/_generated/api.js';
	import Icon from './Icon.svelte';

	const seed = svexMutation(api.test_seed.cargarDatosDemo);
</script>

<button
	type="button"
	data-testid="btn-seed-demo"
	disabled={seed.pending}
	onclick={() => seed.run({})}
	class="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-(--line-strong) bg-(--bg-surface) px-2.5 text-left text-xs font-medium text-(--ink-primary) transition-colors hover:bg-(--bg-hover) disabled:cursor-not-allowed disabled:opacity-50"
>
	<Icon name="database" size={14} class="text-(--ink-muted)" />
	<span class="truncate">{seed.pending ? 'Cargando datos...' : 'Cargar datos demo'}</span>
</button>
