<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import {
		svexValid,
		type SvexFormError,
		type SvexIssue,
		type SvexSubmitContext
	} from '../../src/lib/index.js';

	type Props = {
		mode?: 'handler' | 'onSuccess';
		resetOnSuccess?: boolean;
		handlerFn?: (
			data: { nombre: string; whatsapp: string; paso2Nota?: string },
			ctx: SvexSubmitContext<{ nombre: string; whatsapp: string; paso2Nota?: string }>
		) => unknown;
		onSuccessFn?: (
			res: unknown,
			ctx: SvexSubmitContext<{ nombre: string; whatsapp: string; paso2Nota?: string }>
		) => void | Promise<void>;
		onErrorFn?: (err: SvexFormError) => void;
	};

	const { mode = 'handler', resetOnSuccess, handlerFn, onSuccessFn, onErrorFn }: Props = $props();

	const schema = v.object({
		nombre: v.pipe(v.string('Requerido'), v.trim(), v.minLength(3, 'Mínimo 3')),
		whatsapp: v.pipe(v.string('Requerido'), v.trim(), v.minLength(8, 'Mínimo 8 dígitos')),
		paso2Nota: v.optional(v.string())
	});

	let step = $state<1 | 2>(1);
	let lastErrorType = $state<string>('none');

	const f = untrack(() => {
		const onError = (err: SvexFormError) => {
			lastErrorType = err.type;
			if (
				err.type === 'validation' &&
				err.issues.some((i) => i.path === 'nombre' || i.path === 'whatsapp')
			) {
				step = 1;
			}
			onErrorFn?.(err);
		};

		if (mode === 'handler') {
			return svexValid(
				schema,
				async (data, ctx) => {
					if (handlerFn) {
						return await handlerFn(data, ctx);
					}
					return { ok: true, id: 'reg_1' };
				},
				{
					resetOnSuccess,
					onSuccess: onSuccessFn,
					onError
				}
			);
		}

		return svexValid(schema, {
			resetOnSuccess,
			onSuccess: onSuccessFn,
			onError
		});
	});

	export function getController() {
		return f;
	}

	export function getStep() {
		return step;
	}

	export function setStep(next: 1 | 2) {
		step = next;
	}

	export function applyExternalIssues(issues: ReadonlyArray<SvexIssue>, focus?: boolean) {
		f.setIssues(issues, focus === undefined ? undefined : { focus });
	}
</script>

<form {...f.form} data-testid="ep-form">
	<span data-testid="ep-step">{step}</span>
	<span data-testid="ep-pending">{f.pending ? 'true' : 'false'}</span>
	<span data-testid="ep-server-error">{f.serverError ?? 'none'}</span>
	<span data-testid="ep-last-error-type">{lastErrorType}</span>
	<span data-testid="ep-result">{f.result ? JSON.stringify(f.result) : 'none'}</span>
	<span data-testid="ep-msg">{f.message ? `${f.message.type}:${f.message.text}` : 'none'}</span>

	<input {...f.field('nombre')} type="text" data-testid="ep-nombre" />
	{#if f.errors.nombre}
		<p data-testid="ep-err-nombre">{f.errors.nombre}</p>
	{/if}

	<input {...f.field('whatsapp')} type="text" data-testid="ep-whatsapp" />
	{#if f.errors.whatsapp}
		<p data-testid="ep-err-whatsapp">{f.errors.whatsapp}</p>
	{/if}

	<input {...f.field('paso2Nota')} type="text" data-testid="ep-nota" />
	{#if f.errors.paso2Nota}
		<p data-testid="ep-err-nota">{f.errors.paso2Nota}</p>
	{/if}

	{#if f.errors.$form}
		<p data-testid="ep-err-form">{f.errors.$form}</p>
	{/if}

	<button type="submit" data-testid="ep-submit" disabled={f.pending}>Enviar</button>
</form>
