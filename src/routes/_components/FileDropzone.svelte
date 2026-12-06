<script lang="ts">
	import type { SvexFieldProps, SvexFileItem, SvexUploadProgress } from '#lib';
	import Icon from './Icon.svelte';

	const {
		id,
		label = 'Archivos',
		hint = 'JPG, PNG o WebP',
		accept = 'image/jpeg,image/png,image/webp',
		multiple = true,
		fieldProps,
		files = [],
		error,
		formError,
		uploading = false,
		progress,
		maxTotalBytes,
		onAbort,
		onFileChange,
		inputTestId = 'file-input',
		errorTestId = 'file-error',
		itemTestId = 'file-item',
		removeTestId = 'file-remove'
	}: {
		id: string;
		label?: string;
		hint?: string;
		accept?: string;
		multiple?: boolean;
		fieldProps: SvexFieldProps;
		files?: ReadonlyArray<SvexFileItem>;
		error?: string;
		formError?: string;
		uploading?: boolean;
		progress?: SvexUploadProgress;
		maxTotalBytes?: number;
		onAbort?: () => void;
		onFileChange?: () => void;
		inputTestId?: string;
		errorTestId?: string;
		itemTestId?: string;
		removeTestId?: string;
	} = $props();

	let inputEl = $state<HTMLInputElement | null>(null);
	let dragOver = $state(false);

	const totalSelectedBytes = $derived(files.reduce((sum, f) => sum + f.size, 0));
	const budgetPct = $derived(
		maxTotalBytes ? Math.min(100, Math.round((totalSelectedBytes / maxTotalBytes) * 100)) : 0
	);
	const budgetExceeded = $derived(
		maxTotalBytes !== undefined && totalSelectedBytes > maxTotalBytes
	);

	function formatBytes(bytes: number): string {
		if (bytes >= 1024 * 1024) {
			return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
		}
		if (bytes >= 1024) {
			return `${(bytes / 1024).toFixed(1)} KB`;
		}
		return `${bytes} B`;
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		dragOver = false;
		const dropped = event.dataTransfer?.files;
		if (!dropped || dropped.length === 0 || !inputEl) return;

		try {
			const dt = new DataTransfer();
			const list = multiple ? Array.from(dropped) : [dropped[0]];
			for (const file of list) {
				dt.items.add(file);
			}
			inputEl.files = dt.files;
			inputEl.dispatchEvent(new Event('change', { bubbles: true }));
		} catch {
			// Fallback silencioso si el navegador bloquea asignación de FileList
		}
	}
</script>

<div>
	<div class="mb-1.5 flex items-baseline justify-between gap-2">
		<label for={id} class="text-[13px] font-medium text-(--ink-primary)">{label}</label>
		{#if maxTotalBytes !== undefined}
			<span
				data-testid="{inputTestId}-budget"
				class="font-mono text-xs tabular-nums {budgetExceeded
					? 'font-medium text-(--err-ink)'
					: 'text-(--ink-muted)'}"
			>
				{formatBytes(totalSelectedBytes)} / {formatBytes(maxTotalBytes)}
			</span>
		{/if}
	</div>

	<!-- Dropzone interactiva (drag & drop + clic nativo en label) -->
	<div
		role="region"
		aria-label={label}
		ondragover={(e) => {
			e.preventDefault();
			dragOver = true;
		}}
		ondragleave={() => (dragOver = false)}
		ondrop={handleDrop}
		class="relative rounded-lg border border-dashed px-4 py-4 transition-colors {error || formError
			? 'border-(--err-ink) bg-(--err-bg)'
			: dragOver
				? 'border-(--accent) bg-(--accent-soft)'
				: 'border-(--line-strong) bg-(--bg-subtle) hover:border-(--ink-muted)'}"
	>
		<input
			bind:this={inputEl}
			{id}
			{...fieldProps}
			type="file"
			{multiple}
			{accept}
			aria-describedby={error ? `${id}-error` : undefined}
			data-testid={inputTestId}
			onchange={() => onFileChange?.()}
			class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
		/>
		<div class="pointer-events-none flex items-center gap-3">
			<div
				class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-(--line) bg-(--bg-surface) text-(--ink-secondary)"
			>
				<Icon name="upload" size={16} />
			</div>
			<div class="min-w-0">
				<p class="text-[13px] font-medium text-(--ink-primary)">
					{dragOver ? 'Suelta los archivos aquí' : 'Arrastra archivos o haz clic para seleccionar'}
				</p>
				<p class="text-xs text-(--ink-muted)">{hint}</p>
			</div>
		</div>
	</div>

	{#if maxTotalBytes !== undefined}
		<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-(--bg-hover)">
			<div
				class="h-full rounded-full transition-[width,background-color] duration-200 {budgetExceeded
					? 'bg-(--err-ink)'
					: 'bg-(--accent)'}"
				style:width="{budgetPct}%"
			></div>
		</div>
	{/if}

	{#if error}
		<p id="{id}-error" data-testid={errorTestId} class="wb-error">
			<Icon name="alert" size={14} />
			<span>{error}</span>
		</p>
	{/if}

	{#if formError}
		<p data-testid="{errorTestId}-budget" class="wb-error">
			<Icon name="alert" size={14} />
			<span>{formError}</span>
		</p>
	{/if}

	{#if uploading && progress}
		<div
			data-testid="{inputTestId}-progress"
			class="mt-3 rounded-lg border border-(--accent-border) bg-(--accent-soft) px-3.5 py-2.5 text-xs"
		>
			<div class="flex items-center justify-between gap-2 text-(--accent)">
				<span class="font-medium tabular-nums">Subiendo {progress.percent}%</span>
				<span class="font-mono tabular-nums">
					{formatBytes(progress.loaded)} / {formatBytes(progress.total)}
				</span>
			</div>
			<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-(--bg-surface)">
				<div
					class="h-full rounded-full bg-(--accent) transition-[width] duration-150"
					style:width="{progress.percent}%"
				></div>
			</div>
			{#if onAbort}
				<button
					type="button"
					data-testid="{inputTestId}-abort"
					onclick={onAbort}
					class="mt-2 cursor-pointer text-xs font-medium text-(--err-ink) underline underline-offset-2"
				>
					Cancelar subida
				</button>
			{/if}
		</div>
	{/if}

	{#if files.length > 0}
		<ul
			data-testid="{inputTestId}-list"
			class="mt-3 divide-y divide-(--line) rounded-lg border border-(--line) bg-(--bg-surface)"
		>
			{#each files as item (item.key)}
				<li
					data-testid={itemTestId}
					class="flex items-center justify-between gap-3 px-3 py-2 text-xs"
				>
					<div class="flex min-w-0 items-center gap-2.5">
						{#if item.previewUrl}
							<img
								src={item.previewUrl}
								alt={item.name}
								class="h-9 w-9 shrink-0 rounded-md border border-(--line) object-cover"
							/>
						{:else}
							<div
								class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-(--line) bg-(--bg-subtle) text-(--ink-muted)"
							>
								<Icon name="file" size={16} />
							</div>
						{/if}
						<div class="min-w-0">
							<div class="flex items-center gap-2">
								<span class="truncate font-medium text-(--ink-primary)">{item.name}</span>
								<span
									class="shrink-0 font-mono text-[11px] {item.isNew
										? 'text-(--accent)'
										: 'text-(--ok-ink)'}"
								>
									{item.isNew ? 'nueva' : 'guardada'}
								</span>
							</div>
							<p class="text-[11px] text-(--ink-muted) tabular-nums">
								{item.size > 0 ? formatBytes(item.size) : 'en Convex Storage'}
								{#if item.type}· {item.type}{/if}
							</p>
						</div>
					</div>
					<button
						type="button"
						data-testid={removeTestId}
						onclick={item.remove}
						aria-label="Quitar {item.name}"
						class="wb-btn wb-btn-ghost wb-btn-sm text-(--ink-secondary) hover:text-(--err-ink)"
					>
						<Icon name="x" size={14} />
						<span>Quitar</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
