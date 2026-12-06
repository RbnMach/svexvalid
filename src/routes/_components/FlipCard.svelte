<script lang="ts">
	import type { Snippet } from 'svelte';
	import CodePreview from './CodePreview.svelte';
	import Icon from './Icon.svelte';
	import type { CodeTab } from './inspector.js';

	let {
		title,
		badge,
		frontLabel = 'Vista',
		backLabel = 'Código',
		codeTitle,
		codeTabs,
		flipped = $bindable(false),
		minHeightClass = 'min-h-112.5',
		testIdPrefix = 'flip',
		class: className = '',
		headerExtra,
		children
	}: {
		title: string;
		badge?: string;
		frontLabel?: string;
		backLabel?: string;
		codeTitle?: string;
		codeTabs: ReadonlyArray<CodeTab>;
		flipped?: boolean;
		minHeightClass?: string;
		testIdPrefix?: string;
		class?: string;
		headerExtra?: Snippet;
		children: Snippet;
	} = $props();
</script>

<div
	data-testid="{testIdPrefix}-card"
	data-flipped={flipped ? 'true' : 'false'}
	class="wb-flip-scene {className}"
>
	<div class="wb-flip-inner" class:is-flipped={flipped}>
		<!-- Cara frontal: Formulario / Controles / Tabla en vivo -->
		<section
			inert={flipped}
			aria-hidden={flipped}
			class="wb-flip-face wb-flip-front wb-panel flex flex-col overflow-hidden {minHeightClass} {flipped
				? 'pointer-events-none'
				: ''}"
		>
			<div
				class="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-(--line) px-4"
			>
				<div class="flex min-w-0 items-baseline gap-2">
					<h2 class="truncate text-[14px] font-medium text-(--ink-primary)">{title}</h2>
					{#if badge}
						<span
							class="hidden shrink-0 font-mono text-[11px] text-(--ink-muted) tabular-nums 2xl:inline"
						>
							{badge}
						</span>
					{/if}
				</div>

				<div class="flex shrink-0 items-center gap-1.5">
					{#if headerExtra}
						{@render headerExtra()}
					{/if}

					<div
						role="group"
						aria-label="Cambiar entre {frontLabel} y {backLabel}"
						class="inline-flex rounded-lg border border-(--line) bg-(--bg-subtle) p-0.5"
					>
						<button
							type="button"
							aria-pressed={!flipped}
							onclick={() => (flipped = false)}
							class="h-6 cursor-pointer rounded-[5px] bg-(--bg-surface) px-2 text-[11px] font-medium text-(--ink-primary) shadow-(--shadow-sm)"
						>
							{frontLabel}
						</button>
						<button
							type="button"
							aria-pressed={flipped}
							data-testid="{testIdPrefix}-flip-to-code"
							onclick={() => (flipped = true)}
							class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-(--ink-secondary) transition-colors hover:text-(--ink-primary)"
						>
							<Icon name="code" size={12} />
							<span>{backLabel}</span>
						</button>
					</div>
				</div>
			</div>

			<div class="flex flex-1 flex-col">
				{@render children()}
			</div>
		</section>

		<!-- Cara trasera: Código cliente o servidor coloreado -->
		<section
			inert={!flipped}
			aria-hidden={!flipped}
			class="wb-flip-face wb-flip-back wb-panel flex flex-col overflow-hidden {flipped
				? ''
				: 'pointer-events-none'}"
		>
			<div
				class="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-(--line) px-4"
			>
				<div class="flex min-w-0 items-center gap-2">
					<Icon name="code" size={14} class="shrink-0 text-(--accent)" />
					<h2 class="truncate text-[14px] font-medium text-(--ink-primary)">
						{codeTitle ?? backLabel}
					</h2>
				</div>

				<div
					role="group"
					aria-label="Cambiar entre {frontLabel} y {backLabel}"
					class="inline-flex shrink-0 rounded-lg border border-(--line) bg-(--bg-subtle) p-0.5"
				>
					<button
						type="button"
						aria-pressed={!flipped}
						data-testid="{testIdPrefix}-flip-to-ui"
						onclick={() => (flipped = false)}
						class="h-6 cursor-pointer rounded-[5px] px-2 text-[11px] font-medium text-(--ink-secondary) transition-colors hover:text-(--ink-primary)"
					>
						{frontLabel}
					</button>
					<button
						type="button"
						aria-pressed={flipped}
						onclick={() => (flipped = true)}
						class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] bg-(--accent) px-2 text-[11px] font-medium text-(--accent-ink)"
					>
						<Icon name="code" size={12} />
						<span>{backLabel}</span>
					</button>
				</div>
			</div>

			<CodePreview
				tabs={codeTabs}
				embedded={true}
				fillHeight={true}
				testIdPrefix="{testIdPrefix}-code"
			/>
		</section>
	</div>
</div>
