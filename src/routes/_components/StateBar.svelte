<script lang="ts">
	import type { SvexIssue } from '#lib';
	import type { InspectorEvent } from './inspector.js';

	const {
		valid,
		dirty,
		submitted,
		pending = false,
		uploading = false,
		hasServerUpdate = false,
		dirtyFields = {},
		touchedFields = {},
		errors = [],
		dataSnapshot = {},
		events = [],
		testIdPrefix = 'state'
	}: {
		valid: boolean;
		dirty: boolean;
		submitted: boolean;
		pending?: boolean;
		uploading?: boolean;
		hasServerUpdate?: boolean;
		dirtyFields?: Record<string, boolean>;
		touchedFields?: Record<string, boolean>;
		errors?: ReadonlyArray<SvexIssue>;
		dataSnapshot?: Record<string, unknown>;
		events?: ReadonlyArray<InspectorEvent>;
		testIdPrefix?: string;
	} = $props();

	let expanded = $state(false);

	const dirtyList = $derived(Object.keys(dirtyFields).filter((k) => dirtyFields[k]));
	const touchedList = $derived(Object.keys(touchedFields).filter((k) => touchedFields[k]));
	const latestEvent = $derived(events[0] ?? null);

	function serializeValue(val: unknown): unknown {
		if (typeof File !== 'undefined' && val instanceof File) {
			return `File(${val.name}, ${Math.max(1, Math.round(val.size / 1024))}KB)`;
		}
		if (Array.isArray(val)) {
			return val.map(serializeValue);
		}
		if (val && typeof val === 'object') {
			const rec = val as Record<string, unknown>;
			if ('storageId' in rec && typeof rec.storageId === 'string') {
				return `Existing(${rec.storageId.slice(0, 10)}…)`;
			}
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(rec)) {
				if (v !== undefined) out[k] = serializeValue(v);
			}
			return out;
		}
		return val;
	}

	const compactJson = $derived.by(() => {
		try {
			return JSON.stringify(serializeValue(dataSnapshot));
		} catch {
			return '{}';
		}
	});

	const prettyJson = $derived.by(() => {
		try {
			return JSON.stringify(serializeValue(dataSnapshot), null, 2);
		} catch {
			return '{}';
		}
	});
</script>

<!-- Tarjeta superior compacta SIEMPRE visible con altura fija por banda (0 CLS al hacer blur/focusout) -->
<section
	aria-label="Estado reactivo del validador"
	data-testid="{testIdPrefix}-bar"
	class="wb-panel overflow-hidden"
>
	<!-- Banda 1 (36px fijos, sin wrap): Banderas $state + dirtyFields + touchedFields + errors.all -->
	<div
		class="flex h-9 items-center justify-between gap-3 overflow-x-auto border-b border-(--line) bg-(--bg-subtle) px-4 text-xs whitespace-nowrap"
	>
		<div class="flex min-w-0 items-center gap-3.5">
			<span class="shrink-0 font-mono text-[11px] font-semibold text-(--ink-muted)"> $state </span>

			<div class="flex shrink-0 items-center gap-1.5">
				<span class="h-1.5 w-1.5 rounded-full {valid ? 'bg-(--ok-ink)' : 'bg-(--err-ink)'}"></span>
				<span class="text-(--ink-muted)">valid:</span>
				<span
					data-testid="{testIdPrefix}-valid"
					class="font-mono font-medium {valid ? 'text-(--ok-ink)' : 'text-(--err-ink)'}"
				>
					{valid ? 'true' : 'false'}
				</span>
			</div>

			<div class="flex shrink-0 items-center gap-1.5">
				<span class="h-1.5 w-1.5 rounded-full {dirty ? 'bg-(--warn-ink)' : 'bg-(--ink-muted)/40'}"
				></span>
				<span class="text-(--ink-muted)">dirty:</span>
				<span
					data-testid="{testIdPrefix}-dirty"
					class="font-mono font-medium {dirty ? 'text-(--warn-ink)' : 'text-(--ink-secondary)'}"
				>
					{dirty ? 'true' : 'false'}
				</span>
			</div>

			<div class="flex shrink-0 items-center gap-1.5">
				<span class="h-1.5 w-1.5 rounded-full {submitted ? 'bg-(--accent)' : 'bg-(--ink-muted)/40'}"
				></span>
				<span class="text-(--ink-muted)">submitted:</span>
				<span
					data-testid="{testIdPrefix}-submitted"
					class="font-mono font-medium {submitted ? 'text-(--accent)' : 'text-(--ink-secondary)'}"
				>
					{submitted ? 'true' : 'false'}
				</span>
			</div>

			{#if hasServerUpdate}
				<span
					class="shrink-0 rounded bg-(--warn-bg) px-1.5 py-0.5 font-mono text-[11px] font-medium text-(--warn-ink)"
				>
					hasServerUpdate
				</span>
			{/if}

			{#if uploading}
				<span
					class="shrink-0 rounded bg-(--accent-soft) px-1.5 py-0.5 font-mono text-[11px] font-medium text-(--accent)"
				>
					uploading
				</span>
			{:else if pending}
				<span
					class="shrink-0 rounded bg-(--accent-soft) px-1.5 py-0.5 font-mono text-[11px] font-medium text-(--accent)"
				>
					pending
				</span>
			{/if}

			<span aria-hidden="true" class="h-3.5 w-px shrink-0 bg-(--line-strong)"></span>

			<div class="flex shrink-0 items-center gap-1" title={dirtyList.join(', ') || 'ninguno'}>
				<span class="font-mono text-[11px] text-(--ink-muted)">dirtyFields:</span>
				{#if dirtyList.length === 0}
					<span class="font-mono text-[11px] text-(--ink-muted)">—</span>
				{:else}
					<span
						class="rounded bg-(--warn-bg) px-1.5 py-0.5 font-mono text-[11px] text-(--warn-ink)"
					>
						{dirtyList.slice(0, 2).join(', ')}{dirtyList.length > 2
							? ` +${dirtyList.length - 2}`
							: ''}
					</span>
				{/if}
			</div>

			<div class="flex shrink-0 items-center gap-1" title={touchedList.join(', ') || 'ninguno'}>
				<span class="font-mono text-[11px] text-(--ink-muted)">touchedFields:</span>
				{#if touchedList.length === 0}
					<span class="font-mono text-[11px] text-(--ink-muted)">—</span>
				{:else}
					<span
						class="rounded border border-(--line) bg-(--bg-surface) px-1.5 py-0.5 font-mono text-[11px] text-(--ink-secondary)"
					>
						{touchedList.slice(0, 2).join(', ')}{touchedList.length > 2
							? ` +${touchedList.length - 2}`
							: ''}
					</span>
				{/if}
			</div>
		</div>

		<div class="flex shrink-0 items-center gap-2.5">
			{#if latestEvent}
				<span
					class="hidden max-w-65 truncate font-mono text-[11px] 2xl:inline {latestEvent.kind ===
					'error'
						? 'text-(--err-ink)'
						: latestEvent.kind === 'warn'
							? 'text-(--warn-ink)'
							: latestEvent.kind === 'success'
								? 'text-(--ok-ink)'
								: 'text-(--ink-muted)'}"
					title="{latestEvent.time} · {latestEvent.text}"
				>
					{latestEvent.time} · {latestEvent.text}
				</span>
			{/if}

			<div class="flex items-center gap-1.5">
				<span class="font-mono text-[11px] text-(--ink-muted)">errors.all:</span>
				<span
					data-testid="{testIdPrefix}-error-count"
					class="rounded px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums {errors.length >
					0
						? 'bg-(--err-bg) text-(--err-ink)'
						: 'bg-(--bg-surface) text-(--ink-muted) ring-1 ring-(--line)'}"
				>
					{errors.length}
				</span>
			</div>
		</div>
	</div>

	<!-- Banda 2 (36px fijos, sin wrap): data en vivo (compacto) + primer error activo -->
	<div
		class="flex h-9 items-center justify-between gap-3 overflow-hidden bg-(--bg-surface) px-4 text-xs whitespace-nowrap"
	>
		<div class="flex min-w-0 flex-1 items-center gap-2">
			<span class="shrink-0 font-mono text-[11px] text-(--ink-muted)">data</span>
			<code
				data-testid="{testIdPrefix}-data"
				class="min-w-0 flex-1 truncate rounded bg-(--bg-subtle) px-2 py-0.5 font-mono text-[11px] text-(--ink-primary)"
				title={compactJson}
			>
				{compactJson}
			</code>
			{#if compactJson !== '{}'}
				<button
					type="button"
					onclick={() => (expanded = !expanded)}
					class="shrink-0 cursor-pointer font-mono text-[11px] text-(--accent) hover:underline"
				>
					{expanded ? 'Compactar' : 'JSON'}
				</button>
			{/if}
		</div>

		<div class="flex max-w-[44%] shrink-0 items-center gap-1.5 overflow-hidden">
			{#if errors.length === 0}
				<span class="truncate text-[11px] text-(--ink-muted)">Sin errores activos</span>
			{:else}
				<span
					class="inline-flex max-w-full items-center gap-1 truncate rounded border border-(--err-border) bg-(--err-bg) px-2 py-0.5 text-[11px] text-(--err-ink)"
					title={errors.map((e) => `${e.path || '$form'}: ${e.message}`).join(' · ')}
				>
					<strong class="shrink-0 font-mono font-medium">{errors[0].path || '$form'}:</strong>
					<span class="truncate">{errors[0].message}</span>
				</span>
				{#if errors.length > 1}
					<span class="shrink-0 font-mono text-[11px] text-(--err-ink)">
						+{errors.length - 1}
					</span>
				{/if}
			{/if}
		</div>
	</div>

	{#if expanded}
		<div class="border-t border-(--line) bg-(--bg-subtle) px-4 py-2.5">
			<pre
				class="max-h-40 overflow-auto font-mono text-[11px] leading-relaxed text-(--ink-primary)">{prettyJson}</pre>
		</div>
	{/if}
</section>
