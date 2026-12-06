<script lang="ts">
	import { untrack } from 'svelte';
	import type { FunctionReference } from 'convex/server';
	import * as v from 'valibot';
	import { svexValid, type SvexConvexClient } from '../../src/lib/index.js';

	const {
		client,
		mutationRef,
		registerUpload
	}: {
		client: SvexConvexClient;
		mutationRef: FunctionReference<'mutation'>;
		registerUpload?: false;
	} = $props();

	const soloArchivoSchema = v.object({
		archivoId: v.pipe(
			v.file('Selecciona una imagen'),
			v.mimeType(['image/png', 'image/jpeg'], 'Solo PNG o JPG'),
			v.maxSize(1024 * 1024, 'Máximo 1 MB')
		)
	});

	// Sin pasar `upload` ni `onFileUploaded`: hereda todo de configureSvexValid()
	const form = svexValid(
		soloArchivoSchema,
		untrack(() => mutationRef),
		{
			client: untrack(() => client),
			registerUpload: untrack(() => registerUpload)
		}
	);
</script>

<form {...form.form}>
	<input {...form.field('archivoId')} type="file" data-testid="only-file-input" />
	{#if form.errors.archivoId}
		<p data-testid="only-file-err">{form.errors.archivoId}</p>
	{/if}
	<button type="submit" data-testid="only-file-submit">Subir</button>
</form>
