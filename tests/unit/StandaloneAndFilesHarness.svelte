<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import type { FunctionReference } from 'convex/server';
	import { svexValid, type SvexConvexClient, type SvexUploadAdapter } from '../../src/lib/index.js';

	type Props = {
		client?: SvexConvexClient;
		mutationRef?: FunctionReference<'mutation'>;
		uploadAdapter?: SvexUploadAdapter;
		onSuccessSpy?: (res: unknown) => void;
		onErrorSpy?: (err: unknown) => void;
	};

	const { client, mutationRef, uploadAdapter, onSuccessSpy, onErrorSpy }: Props = $props();

	const standaloneSchema = v.object({
		titulo: v.pipe(v.string('Título requerido'), v.trim(), v.minLength(3, 'Mínimo 3 letras')),
		fotos: v.pipe(
			v.array(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/png', 'image/jpeg'], 'Solo PNG o JPG'),
					v.maxSize(1024 * 1024, 'Máximo 1 MB')
				)
			),
			v.minLength(1, 'Sube al menos 1 foto')
		)
	});

	const avatarSchema = v.object({
		foto: v.pipe(v.file('Selecciona una foto'), v.mimeType(['image/png'], 'Solo PNG'))
	});

	const standalone = untrack(() =>
		mutationRef
			? svexValid(standaloneSchema, mutationRef, {
					client,
					upload: uploadAdapter,
					onSuccess: (res) => onSuccessSpy?.(res),
					onError: (err) => onErrorSpy?.(err)
				})
			: svexValid(standaloneSchema, {
					onSuccess: (res) => onSuccessSpy?.(res),
					onError: (err) => onErrorSpy?.(err)
				})
	);

	const instant = untrack(() =>
		mutationRef
			? svexValid(avatarSchema, mutationRef, {
					client,
					upload: uploadAdapter,
					onSuccess: (res) => onSuccessSpy?.(res),
					onError: (err) => onErrorSpy?.(err)
				})
			: svexValid(avatarSchema, {
					onSuccess: (res) => onSuccessSpy?.(res),
					onError: (err) => onErrorSpy?.(err)
				})
	);
</script>

<!-- Sin <form>: controles sueltos texto + archivo -->
<div data-testid="standalone-box">
	<input {...standalone.field('titulo')} type="text" data-testid="standalone-titulo" />
	{#if standalone.errors.titulo}
		<p data-testid="standalone-err-titulo">{standalone.errors.titulo}</p>
	{/if}

	<input {...standalone.field('fotos')} type="file" multiple data-testid="standalone-fotos" />
	{#if standalone.errors.fotos}
		<p data-testid="standalone-err-fotos">{standalone.errors.fotos}</p>
	{/if}

	<div data-testid="standalone-files-list">
		{#each standalone.files('fotos') as item (item.key)}
			<div data-testid="file-item">
				<span data-testid="file-name">{item.name}</span>
				<span data-testid="file-preview">{item.previewUrl ?? 'none'}</span>
				<button type="button" data-testid="file-remove" onclick={item.remove}>Quitar</button>
			</div>
		{/each}
	</div>

	{#if standalone.uploading}
		<span data-testid="upload-percent">{standalone.progress().percent}</span>
		<button type="button" data-testid="btn-abort" onclick={standalone.abortUpload}>Cancelar</button>
	{/if}

	<button type="button" data-testid="standalone-submit" onclick={() => standalone.submit()}>
		Enviar sin form
	</button>
</div>

<!-- Subida instantánea en onchange sin <form> ni botón -->
<div data-testid="instant-box">
	<input
		{...instant.field('foto')}
		type="file"
		data-testid="instant-foto"
		onchange={() => instant.submit()}
	/>
	{#if instant.errors.foto}
		<p data-testid="instant-err-foto">{instant.errors.foto}</p>
	{/if}
	<span data-testid="instant-preview">{instant.preview('foto') ?? 'none'}</span>
</div>
