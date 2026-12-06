<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import type { FunctionReference } from 'convex/server';
	import { svexValid, type SvexConvexClient, type SvexUploadAdapter } from '../../src/lib/index.js';

	type Props = {
		client?: SvexConvexClient;
		mutationRef?: FunctionReference<'mutation'>;
		uploadAdapter?: SvexUploadAdapter;
		maxTotalBytes?: number;
		onSlugValidate?: (
			val: string,
			ctx: { signal: AbortSignal }
		) => Promise<string | null | undefined>;
		onFileUploaded?: (storageId: string, file: File) => void;
	};

	const {
		client,
		mutationRef,
		uploadAdapter,
		maxTotalBytes,
		onSlugValidate,
		onFileUploaded
	}: Props = $props();

	const schema = v.object({
		slug: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3')),
		archivos: v.optional(v.array(v.file('Archivo inválido')))
	});

	const f = untrack(() =>
		mutationRef
			? svexValid(schema, mutationRef, {
					client,
					upload: uploadAdapter,
					maxTotalBytes,
					maxTotalBytesMessage: 'Presupuesto total excedido',
					validateOn: 'live',
					debounce: 20,
					onFileUploaded: (id, file) => onFileUploaded?.(id, file),
					fieldValidators: onSlugValidate
						? {
								slug: (val, ctx) => onSlugValidate(val, ctx)
							}
						: undefined
				})
			: svexValid(schema, {
					maxTotalBytes,
					maxTotalBytesMessage: 'Presupuesto total excedido',
					validateOn: 'live',
					debounce: 20,
					fieldValidators: onSlugValidate
						? {
								slug: (val, ctx) => onSlugValidate(val, ctx)
							}
						: undefined
				})
	);
</script>

<form {...f.form}>
	<input {...f.field('slug')} type="text" data-testid="adv-slug" />
	{#if f.errors.slug}
		<p data-testid="adv-err-slug">{f.errors.slug}</p>
	{/if}

	<input {...f.field('archivos')} type="file" multiple data-testid="adv-files" />
	{#if f.errors.$form}
		<p data-testid="adv-err-form">{f.errors.$form}</p>
	{/if}

	<button type="submit" data-testid="adv-submit">Enviar</button>
</form>
