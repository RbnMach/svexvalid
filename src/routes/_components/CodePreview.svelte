<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from './Icon.svelte';
	import type { CodeTab } from './inspector.js';
	import { tokenizeCode } from './syntax.js';

	const {
		tabs,
		embedded = false,
		fillHeight = false,
		testIdPrefix = 'code'
	}: {
		tabs: ReadonlyArray<CodeTab>;
		embedded?: boolean;
		fillHeight?: boolean;
		testIdPrefix?: string;
	} = $props();

	let activeId = $state(untrack(() => tabs[0]?.id ?? ''));
	let copied = $state(false);

	const activeTab = $derived(tabs.find((t) => t.id === activeId) ?? tabs[0]);
	const tokenLines = $derived(activeTab ? tokenizeCode(activeTab.code) : []);

	async function copyCode() {
		if (!activeTab) return;
		try {
			await navigator.clipboard.writeText(activeTab.code);
			copied = true;
			setTimeout(() => (copied = false), 1800);
		} catch {
			// Ignorar si clipboard no está disponible en entorno sin permisos
		}
	}
</script>

<div
	data-testid="{testIdPrefix}-viewer"
	class="{embedded ? 'flex min-h-0 flex-col' : 'wb-panel flex flex-col overflow-hidden'} {fillHeight
		? 'flex-1'
		: ''}"
>
	<div
		class="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-(--line) bg-(--bg-subtle) px-3.5 py-2"
	>
		<div class="flex shrink-0 items-center gap-1" role="tablist" aria-label="Archivos de ejemplo">
			{#each tabs as tab (tab.id)}
				{@const active = activeTab?.id === tab.id}
				<button
					type="button"
					role="tab"
					aria-selected={active}
					data-testid="{testIdPrefix}-tab-{tab.id}"
					onclick={() => {
						activeId = tab.id;
						copied = false;
					}}
					class="h-7 shrink-0 cursor-pointer rounded-md px-2.5 text-xs whitespace-nowrap transition-colors {active
						? 'bg-(--bg-surface) font-medium text-(--ink-primary) shadow-(--shadow-sm) ring-1 ring-(--line)'
						: 'text-(--ink-secondary) hover:text-(--ink-primary)'}"
				>
					{tab.label}
				</button>
			{/each}
		</div>

		<div class="flex min-w-0 items-center gap-2">
			{#if activeTab?.filename}
				<span
					title={activeTab.filename}
					class="hidden truncate font-mono text-[11px] text-(--ink-muted) sm:inline"
				>
					{activeTab.filename}
				</span>
			{/if}
			<button
				type="button"
				data-testid="{testIdPrefix}-copy"
				onclick={copyCode}
				class="wb-btn wb-btn-secondary wb-btn-sm shrink-0"
			>
				<Icon name={copied ? 'check' : 'copy'} size={13} />
				<span>{copied ? 'Copiado' : 'Copiar'}</span>
			</button>
		</div>
	</div>

	{#if activeTab}
		<div
			data-testid="{testIdPrefix}-content"
			class="overflow-auto bg-(--syn-bg) py-3 font-mono text-[12px] leading-[1.65] {fillHeight
				? 'min-h-0 flex-1'
				: 'max-h-110'}"
		>
			<pre class="m-0 min-w-max pr-4"><code class="block"
					>{#each tokenLines as line, idx (idx)}<div
							class="flex px-3 hover:bg-(--bg-hover)/50"><span
								aria-hidden="true"
								class="mr-3.5 w-6 shrink-0 text-right text-[11px] text-(--syn-gutter) tabular-nums select-none"
								>{idx + 1}</span
							><span class="whitespace-pre"
								>{#if line.length === 0}&nbsp;{:else}{#each line as tok, tIdx (tIdx)}<span
											class="tok-{tok.type}">{tok.value}</span
										>{/each}{/if}</span
							></div>{/each}</code
				></pre>
		</div>
	{/if}
</div>
