<script lang="ts">
	import { untrack } from 'svelte';
	import type { FunctionReference } from 'convex/server';
	import * as v from 'valibot';
	import {
		svexValid,
		type SvexConvexClient,
		type SvexExistingFile,
		type SvexUploadAdapter
	} from '../../src/lib/index.js';

	const {
		client,
		mutationRef,
		uploadAdapter,
		initialFiles
	}: {
		client: SvexConvexClient;
		mutationRef: FunctionReference<'mutation'>;
		uploadAdapter: SvexUploadAdapter;
		initialFiles: SvexExistingFile[];
	} = $props();

	const schema = v.object({
		imagenesIds: v.optional(
			v.pipe(
				v.array(
					v.pipe(
						v.file('Archivo inválido'),
						v.mimeType(['image/png'], 'Solo PNG'),
						v.maxSize(1024 * 1024, 'Máx 1 MB')
					)
				),
				v.maxLength(5, 'Máx 5')
			)
		)
	});

	const form = svexValid(
		schema,
		untrack(() => mutationRef),
		{
			client: untrack(() => client),
			upload: untrack(() => uploadAdapter),
			resetOnSuccess: false,
			initial: { imagenesIds: untrack(() => initialFiles) }
		}
	);
</script>

<div>
	<input {...form.field('imagenesIds')} type="file" multiple data-testid="edit-files-input" />
	<ul data-testid="edit-files-list">
		{#each form.files('imagenesIds') as item, idx (item.key)}
			<li data-testid="edit-file-row">
				<span>{item.name} ({item.isNew ? 'new' : 'saved'})</span>
				<button type="button" data-testid="edit-remove-{idx}" onclick={item.remove}>Quitar</button>
			</li>
		{/each}
	</ul>
	<button type="button" data-testid="edit-submit" onclick={() => void form.submit()}>
		Guardar
	</button>
</div>
