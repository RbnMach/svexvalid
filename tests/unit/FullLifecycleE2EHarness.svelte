<script lang="ts">
	import type { StandardSchemaV1 } from '@standard-schema/spec';
	import type { FunctionReference } from 'convex/server';
	import {
		svexValid,
		type SvexConvexClient,
		type SvexRegisterUploadMutationRef,
		type SvexUploadAdapter
	} from '../../src/lib/index.js';

	interface Props {
		schema: StandardSchemaV1<Record<string, unknown>, Record<string, unknown>>;
		mutationRef: FunctionReference<'mutation'>;
		client: SvexConvexClient;
		useFormTag?: boolean;
		initial?: Record<string, unknown>;
		extra?: Record<string, unknown>;
		uploadAdapter?: SvexUploadAdapter;
		registerUpload?: SvexRegisterUploadMutationRef;
		maxTotalBytes?: number;
	}

	let {
		schema,
		mutationRef,
		client,
		useFormTag = true,
		initial,
		extra,
		uploadAdapter,
		registerUpload,
		maxTotalBytes
	}: Props = $props();

	const f = svexValid((() => schema)(), (() => mutationRef)(), {
		client: (() => client)(),
		initial: (() => initial)(),
		extra: (() => extra)(),
		upload: (() => uploadAdapter)(),
		registerUpload: (() => registerUpload)(),
		maxTotalBytes: (() => maxTotalBytes)(),
		validateOn: 'auto'
	});

	export function getController() {
		return f;
	}
</script>

{#if useFormTag}
	<form {...f.form} data-testid="e2e-form">
		<input {...f.field('nombre')} type="text" data-testid="e2e-nombre" />
		{#if f.errors.nombre}<span data-testid="e2e-err-nombre">{f.errors.nombre}</span>{/if}

		<input {...f.field('email')} type="email" data-testid="e2e-email" />
		{#if f.errors.email}<span data-testid="e2e-err-email">{f.errors.email}</span>{/if}

		<input {...f.field('slug')} type="text" data-testid="e2e-slug" />
		{#if f.errors.slug}<span data-testid="e2e-err-slug">{f.errors.slug}</span>{/if}

		<input {...f.field('precio')} type="number" data-testid="e2e-precio" />
		{#if f.errors.precio}<span data-testid="e2e-err-precio">{f.errors.precio}</span>{/if}

		<input {...f.field('imagenesIds')} type="file" multiple data-testid="e2e-files" />
		{#if f.errors.imagenesIds}<span data-testid="e2e-err-files">{f.errors.imagenesIds}</span>{/if}

		{#each f.files('imagenesIds') as item, idx (item.key)}
			<div data-testid="e2e-file-item-{idx}">
				<span data-testid="e2e-file-name-{idx}">{item.name}</span>
				<button type="button" data-testid="e2e-file-remove-{idx}" onclick={item.remove}>
					Quitar
				</button>
			</div>
		{/each}

		{#if f.errors.$form}<span data-testid="e2e-err-form">{f.errors.$form}</span>{/if}
		{#if f.message}<span data-testid="e2e-msg">{f.message.type}:{f.message.text}</span>{/if}

		<button type="submit" data-testid="e2e-submit">Guardar</button>
	</form>
{:else}
	<!-- Controles sueltos SIN etiqueta <form> -->
	<div data-testid="e2e-noform">
		<input {...f.field('nombre')} type="text" data-testid="e2e-nombre" />
		{#if f.errors.nombre}<span data-testid="e2e-err-nombre">{f.errors.nombre}</span>{/if}

		<input {...f.field('precio')} type="number" data-testid="e2e-precio" />
		{#if f.errors.precio}<span data-testid="e2e-err-precio">{f.errors.precio}</span>{/if}

		<input {...f.field('imagenesIds')} type="file" multiple data-testid="e2e-files" />
		{#if f.errors.imagenesIds}<span data-testid="e2e-err-files">{f.errors.imagenesIds}</span>{/if}

		{#each f.files('imagenesIds') as item, idx (item.key)}
			<div data-testid="e2e-file-item-{idx}">
				<span data-testid="e2e-file-name-{idx}">{item.name}</span>
				<button type="button" data-testid="e2e-file-remove-{idx}" onclick={item.remove}>
					Quitar
				</button>
			</div>
		{/each}

		{#if f.errors.$form}<span data-testid="e2e-err-form">{f.errors.$form}</span>{/if}
		{#if f.message}<span data-testid="e2e-msg">{f.message.type}:{f.message.text}</span>{/if}

		<button type="button" data-testid="e2e-submit" onclick={() => void f.submit()}>
			Guardar sin form
		</button>
	</div>
{/if}
