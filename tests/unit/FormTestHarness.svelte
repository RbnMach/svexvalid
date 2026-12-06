<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import type { FunctionReference } from 'convex/server';
	import {
		svexValid,
		type SvexClientMessage,
		type SvexConvexClient,
		type SvexValidateMode
	} from '../../src/lib/index.js';

	type Props = {
		client?: SvexConvexClient;
		mutationRef?: FunctionReference<'mutation'>;
		validateOn?: SvexValidateMode;
		debounce?: number;
		resetOnSuccess?: boolean;
		keepInCallback?: boolean;
		onMessageSpy?: (msg: SvexClientMessage) => void;
		onSuccessSpy?: (res: unknown) => void;
		onErrorSpy?: (err: unknown) => void;
	};

	const {
		client,
		mutationRef,
		validateOn = 'auto',
		debounce = 50,
		resetOnSuccess,
		keepInCallback = false,
		onMessageSpy,
		onSuccessSpy,
		onErrorSpy
	}: Props = $props();

	const schema = v.object({
		nombre: v.pipe(v.string('Requerido'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
		precio: v.pipe(v.number('Precio inválido'), v.minValue(1, 'Mayor o igual a 1')),
		categoria: v.optional(v.string()),
		activo: v.optional(v.boolean()),
		prioridad: v.optional(v.string()),
		tags: v.optional(v.array(v.string())),
		notas: v.optional(v.string())
	});

	let showNotas = $state(true);

	const p = untrack(() => {
		const baseOptions = {
			validateOn,
			debounce,
			resetOnSuccess,
			client,
			onMessage: (msg: SvexClientMessage) => onMessageSpy?.(msg),
			onSuccess: (res: unknown, ctx: { keep: () => void }) => {
				if (keepInCallback) ctx.keep();
				onSuccessSpy?.(res);
			},
			onError: (err: unknown) => onErrorSpy?.(err)
		};

		return mutationRef
			? svexValid(schema, mutationRef, baseOptions)
			: svexValid(schema, baseOptions);
	});

	export function getController() {
		return p;
	}
</script>

<form {...p.form} data-testid="main-form">
	<label>
		Nombre
		<input {...p.field('nombre')} type="text" data-testid="input-nombre" />
	</label>
	{#if p.errors.nombre}
		<p data-testid="err-nombre">{p.errors.nombre}</p>
	{/if}

	<label>
		Precio
		<input {...p.field('precio')} type="number" step="0.01" data-testid="input-precio" />
	</label>
	{#if p.errors.precio}
		<p data-testid="err-precio">{p.errors.precio}</p>
	{/if}

	<label>
		Categoría
		<select {...p.field('categoria')} data-testid="select-categoria">
			<option value="">Selecciona</option>
			<option value="electronica">Electrónica</option>
			<option value="hogar">Hogar</option>
		</select>
	</label>

	<label>
		<input {...p.field('activo')} type="checkbox" data-testid="check-activo" />
		Activo
	</label>

	<label>
		<input {...p.field('prioridad', 'alta')} type="radio" data-testid="radio-alta" />
		Alta
	</label>
	<label>
		<input {...p.field('prioridad', 'baja')} type="radio" data-testid="radio-baja" />
		Baja
	</label>

	<label>
		<input {...p.field('tags')} type="checkbox" value="nuevo" data-testid="tag-nuevo" />
		Nuevo
	</label>
	<label>
		<input {...p.field('tags')} type="checkbox" value="oferta" data-testid="tag-oferta" />
		Oferta
	</label>

	{#if showNotas}
		<textarea {...p.field('notas')} data-testid="textarea-notas"></textarea>
	{/if}

	<button type="button" data-testid="toggle-notas" onclick={() => (showNotas = !showNotas)}>
		Toggle notas
	</button>

	{#if p.errors.$form}
		<p data-testid="err-form">{p.errors.$form}</p>
	{/if}

	{#if p.message}
		<p data-testid="form-message">{p.message.type}:{p.message.text}</p>
	{/if}

	<span data-testid="state-pending">{p.pending ? 'yes' : 'no'}</span>
	<span data-testid="state-dirty">{p.dirty ? 'yes' : 'no'}</span>
	<span data-testid="state-valid">{p.valid ? 'yes' : 'no'}</span>

	<button type="submit" data-testid="btn-submit" disabled={p.pending}>Guardar</button>
	<button type="reset" data-testid="btn-reset">Limpiar</button>
</form>
