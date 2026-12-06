<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ValidatorLib } from './_components/guideData.js';
	import LandingHero from './_components/LandingHero.svelte';
	import ScrollGuideSteps from './_components/ScrollGuideSteps.svelte';
	import SvexLogo from './_components/SvexLogo.svelte';

	let lib = $state<ValidatorLib>('valibot');
</script>

<!-- 1. Hero llamativo con flujo resumido continuamente animado por animejs v5 -->
<LandingHero bind:lib />

<!-- 2. Recorrido guiado al hacer scroll: explicación clara -> flujo + código animado -> ejemplo REAL -->
<ScrollGuideSteps {lib} />

<!-- 3. Cierre simple y ordenado -->
<footer class="border-t border-(--hui-border) bg-black/50">
	<div
		class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-xs text-(--hui-ink-muted) sm:px-6"
	>
		<div class="flex items-center gap-2.5 text-(--hui-ink)">
			<SvexLogo size={22} variant="icon" showWordmark={true} />
			<span class="font-mono text-[11px] text-(--hui-ink-muted)">v0.1.0 · MIT</span>
		</div>

		<div class="flex flex-wrap items-center gap-4 font-mono text-[11px]">
			<a href={resolve('/formulario')} class="hover:text-(--hui-ink)">/formulario</a>
			<a href={resolve('/sin-form')} class="hover:text-(--hui-ink)">/sin-form</a>
			<a href={resolve('/archivos')} class="hover:text-(--hui-ink)">/archivos</a>
			<a href={resolve('/lista-for')} class="hover:text-(--hui-ink)">/lista-for</a>
		</div>
	</div>
</footer>
