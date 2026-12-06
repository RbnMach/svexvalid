<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import type { FunctionReference } from 'convex/server';
	import {
		svexValid,
		type SvexConvexClient,
		type SvexExistingFile,
		type SvexUploadAdapter,
		type SvexValidateMode
	} from '../../src/lib/index.js';

	let {
		mode = 'eager',
		client,
		mutationRef,
		uploadAdapter,
		initialFoto,
		initialTags = ['uno'],
		onSuccessThrow = false,
		onErrorSpy
	}: {
		mode?: SvexValidateMode;
		client?: SvexConvexClient;
		mutationRef?: FunctionReference<'mutation'>;
		uploadAdapter?: SvexUploadAdapter;
		initialFoto?: SvexExistingFile;
		initialTags?: string[];
		onSuccessThrow?: boolean;
		onErrorSpy?: (err: unknown) => void;
	} = $props();

	const schema = v.pipe(
		v.object({
			pass: v.pipe(v.string('Requerido'), v.minLength(4, 'Mínimo 4')),
			confirm: v.pipe(v.string('Requerido'), v.minLength(1, 'Confirma')),
			tags: v.optional(v.array(v.string())),
			foto: v.optional(v.file('Archivo inválido'))
		}),
		v.check((val) => val.pass === val.confirm, 'Las contraseñas no coinciden')
	);

	const ctrl = untrack(() => {
		const initialValues = {
			pass: '',
			confirm: '',
			tags: initialTags,
			...(initialFoto ? { foto: initialFoto } : {})
		};

		const baseOptions = {
			initial: initialValues,
			validateOn: () => mode,
			upload: uploadAdapter,
			client,
			onSuccess() {
				if (onSuccessThrow) {
					throw new Error('UI callback boom');
				}
			},
			onError(err: unknown) {
				onErrorSpy?.(err);
			}
		};

		return mutationRef
			? svexValid(schema, mutationRef as never, baseOptions as never)
			: svexValid(schema, baseOptions as never);
	});

	export function getController() {
		return ctrl;
	}
</script>

<div>
	<input data-testid="sec-pass" type="text" {...ctrl.field('pass')} />
	{#if ctrl.errors.pass}
		<p data-testid="sec-err-pass">{ctrl.errors.pass}</p>
	{/if}

	<input data-testid="sec-confirm" type="text" {...ctrl.field('confirm')} />
	{#if ctrl.errors.confirm}
		<p data-testid="sec-err-confirm">{ctrl.errors.confirm}</p>
	{/if}

	{#if ctrl.errors.$form}
		<p data-testid="sec-err-form">{ctrl.errors.$form}</p>
	{/if}

	<!-- Grupo de 1 solo checkbox con initial array ['uno'] -->
	<input data-testid="sec-tag-uno" type="checkbox" value="uno" {...ctrl.field('tags')} />

	<input data-testid="sec-foto" type="file" {...ctrl.field('foto')} />

	<span data-testid="sec-valid">{String(ctrl.valid)}</span>
	<span data-testid="sec-pending">{String(ctrl.pending)}</span>
	<span data-testid="sec-server-error">{ctrl.serverError ?? 'none'}</span>
	<span data-testid="sec-preview">{ctrl.preview('foto') ?? 'none'}</span>
	<span data-testid="sec-tags-json">{JSON.stringify(ctrl.data.tags)}</span>

	<button type="button" data-testid="sec-submit" onclick={() => void ctrl.submit()}>Enviar</button>
	<button type="button" data-testid="sec-reset" onclick={() => ctrl.reset()}>Reset</button>
</div>
