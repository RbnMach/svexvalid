<script lang="ts">
	import type { SvexValidateMode } from '#lib';

	let {
		mode = $bindable<SvexValidateMode>('auto'),
		debounceMs = $bindable<number>(300),
		prefix = 'mode',
		embedded = false,
		onModeChange
	}: {
		mode: SvexValidateMode;
		debounceMs: number;
		prefix?: string;
		embedded?: boolean;
		onModeChange?: (nextMode: SvexValidateMode) => void;
	} = $props();

	const modeOptions: ReadonlyArray<{
		value: SvexValidateMode;
		label: string;
		detail: string;
	}> = [
		{
			value: 'auto',
			label: 'auto',
			detail:
				'Silencioso al empezar; valida al salir si editaste el campo (o tras validar/enviar) y luego pasa a live.'
		},
		{
			value: 'live',
			label: 'live',
			detail:
				'Muestra errores nuevos tras el debounce al escribir, los limpia al instante al corregir y valida al blur.'
		},
		{
			value: 'blur',
			label: 'blur',
			detail:
				'Espera a perder el foco para mostrar errores nuevos; al corregir un error previo lo limpia al instante.'
		},
		{
			value: 'submit',
			label: 'submit',
			detail:
				'Solo valida al ejecutar submit() o validate(); al corregir un campo con error lo limpia al instante.'
		},
		{
			value: 'eager',
			label: 'eager',
			detail:
				'Valida desde el primer instante (al cargar) y en cada cambio sin espera; ideal para botones disabled={!f.valid}.'
		}
	];

	const debouncePresets = [0, 150, 300, 700] as const;

	const activeMeta = $derived(modeOptions.find((m) => m.value === mode) ?? modeOptions[0]);

	function selectMode(next: SvexValidateMode) {
		mode = next;
		onModeChange?.(next);
	}
</script>

<div
	class={embedded ? 'border-b border-(--line) bg-(--bg-subtle) px-5 py-3' : 'wb-panel px-4 py-3'}
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div class="flex flex-wrap items-center gap-3">
			<span class="text-[13px] font-medium text-(--ink-secondary)">Validación</span>
			<div
				role="group"
				aria-label="Modo de validación"
				class="inline-flex rounded-lg border border-(--line) bg-(--bg-subtle) p-0.5"
			>
				{#each modeOptions as opt (opt.value)}
					{@const active = mode === opt.value}
					<button
						type="button"
						data-testid="{prefix}-{opt.value}"
						aria-pressed={active}
						onclick={() => selectMode(opt.value)}
						class="h-7 cursor-pointer rounded-md px-3 font-mono text-xs transition-colors {active
							? 'bg-(--bg-surface) font-medium text-(--ink-primary) shadow-(--shadow-sm)'
							: 'text-(--ink-secondary) hover:text-(--ink-primary)'}"
					>
						{opt.label}
					</button>
				{/each}
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<span class="text-xs text-(--ink-muted)">Debounce texto</span>
			<div
				role="group"
				aria-label="Debounce en milisegundos"
				class="inline-flex rounded-lg border border-(--line) bg-(--bg-subtle) p-0.5"
			>
				{#each debouncePresets as ms (ms)}
					{@const active = debounceMs === ms}
					<button
						type="button"
						data-testid="{prefix}-debounce-{ms}"
						aria-pressed={active}
						onclick={() => (debounceMs = ms)}
						class="h-7 cursor-pointer rounded-md px-2.5 font-mono text-xs tabular-nums transition-colors {active
							? 'bg-(--bg-surface) font-medium text-(--accent) shadow-(--shadow-sm)'
							: 'text-(--ink-secondary) hover:text-(--ink-primary)'}"
					>
						{ms}ms
					</button>
				{/each}
			</div>
		</div>
	</div>

	<p
		data-testid="{prefix}-explanation"
		class="mt-2.5 border-t border-(--line) pt-2.5 text-xs leading-relaxed text-(--ink-secondary)"
	>
		<span class="font-medium text-(--ink-primary)">{activeMeta.label}:</span>
		{activeMeta.detail}
		<span class="text-(--ink-muted)">
			Los archivos (<code>type="file"</code>) siempre validan al instante.
		</span>
	</p>
</div>
