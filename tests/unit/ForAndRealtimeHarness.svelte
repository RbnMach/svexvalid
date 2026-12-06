<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import type { FunctionReference } from 'convex/server';
	import { svexValid, svexMutation, type SvexConvexClient } from '../../src/lib/index.js';

	type Item = { id: string; nombre: string };

	type Props = {
		client: SvexConvexClient;
		editRef: FunctionReference<'mutation'>;
		deleteRef: FunctionReference<'mutation'>;
		initialDoc: Item;
		items: Item[];
	};

	const { client, editRef, deleteRef, initialDoc, items }: Props = $props();

	let serverDoc = $state<Item>(untrack(() => ({ id: initialDoc.id, nombre: initialDoc.nombre })));

	const schema = v.object({
		nombre: v.pipe(v.string(), v.trim(), v.minLength(2, 'Muy corto'))
	});

	const liveForm = untrack(() =>
		svexValid(schema, editRef, {
			client,
			initial: () => ({ nombre: serverDoc.nombre }),
			extra: () => ({ id: serverDoc.id })
		})
	);

	const rowForms = untrack(() => svexValid(schema, editRef, { client }));
	const deleter = untrack(() => svexMutation(deleteRef, { client }));

	export function pushServerUpdate(nextName: string) {
		serverDoc = { ...serverDoc, nombre: nextName };
	}
</script>

<!-- Formulario reactivo con initial: () => doc -->
<form {...liveForm.form} data-testid="live-form">
	<input {...liveForm.field('nombre')} type="text" data-testid="live-nombre" />
	<span data-testid="live-dirty">{liveForm.dirty ? 'yes' : 'no'}</span>
	<span data-testid="live-has-update">{liveForm.hasServerUpdate ? 'yes' : 'no'}</span>
	<button type="button" data-testid="btn-sync" onclick={liveForm.syncServerData}>
		Sincronizar
	</button>
	<button type="submit" data-testid="live-submit">Guardar</button>
</form>

<!-- Lista con .for() para edición y svexMutation.for() para borrado -->
<div data-testid="rows-list">
	{#each items as item (item.id)}
		{@const rf = rowForms.for(item.id, {
			initial: { nombre: item.nombre },
			extra: { id: item.id }
		})}
		{@const del = deleter.for(item.id)}
		<div data-testid="row-{item.id}">
			<form {...rf.form}>
				<input {...rf.field('nombre')} type="text" data-testid="row-input-{item.id}" />
				<button type="submit" data-testid="row-save-{item.id}" disabled={rf.pending}>
					{rf.pending ? 'Guardando' : 'Guardar'}
				</button>
			</form>
			<button
				type="button"
				data-testid="row-del-{item.id}"
				disabled={del.pending}
				onclick={() => del.run({ id: item.id })}
			>
				{del.pending ? 'Eliminando...' : 'Eliminar'}
			</button>
		</div>
	{/each}
</div>
