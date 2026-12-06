<script lang="ts">
	import { untrack } from 'svelte';
	import * as v from 'valibot';
	import { z } from 'zod';
	import { svexValid, type SvexValidateMode } from '../../src/lib/index.js';

	const {
		engine = 'valibot',
		initialMode = 'auto',
		initialDebounce = 120,
		maxTotalBytes = 1024,
		onSlugCheck
	}: {
		engine?: 'valibot' | 'zod';
		initialMode?: SvexValidateMode;
		initialDebounce?: number;
		maxTotalBytes?: number;
		onSlugCheck?: (val: string, signal: AbortSignal) => Promise<string | null>;
	} = $props();

	let mode = $state<SvexValidateMode>(untrack(() => initialMode));
	let debounceMs = $state(untrack(() => initialDebounce));
	let showExtra = $state(true);
	let lastSubmitResult = $state<string>('');
	let lastPartialResult = $state<string>('');

	const valibotSchema = v.object({
		nombre: v.pipe(v.string('Nombre requerido'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
		precio: v.pipe(v.number('Precio inválido'), v.minValue(1, 'Mínimo 1')),
		prioridad: v.picklist(['alta', 'media', 'baja'], 'Prioridad inválida'),
		acepta: v.literal(true, 'Debes aceptar'),
		rol: v.picklist(['admin', 'editor'], 'Rol inválido'),
		tags: v.pipe(v.array(v.string()), v.minLength(1, 'Elige al menos 1 tag')),
		direccion: v.object({
			calle: v.pipe(v.string('Calle requerida'), v.trim(), v.minLength(3, 'Calle corta'))
		}),
		slug: v.pipe(v.string('Slug requerido'), v.trim(), v.minLength(3, 'Slug muy corto')),
		extraNota: v.optional(v.pipe(v.string(), v.minLength(2, 'Nota corta'))),
		archivos: v.optional(
			v.pipe(
				v.array(
					v.pipe(
						v.file('Archivo inválido'),
						v.mimeType(['image/png'], 'Solo PNG'),
						v.maxSize(2048, 'Máximo 2 KB')
					)
				),
				v.maxLength(3, 'Máximo 3 archivos')
			)
		)
	});

	const zodSchema = z.object({
		nombre: z.string('Nombre requerido').trim().min(3, 'Mínimo 3 caracteres'),
		precio: z.number('Precio inválido').min(1, 'Mínimo 1'),
		prioridad: z.enum(['alta', 'media', 'baja'], 'Prioridad inválida'),
		acepta: z.literal(true, { message: 'Debes aceptar' }),
		rol: z.enum(['admin', 'editor'], 'Rol inválido'),
		tags: z.array(z.string()).min(1, 'Elige al menos 1 tag'),
		direccion: z.object({
			calle: z.string('Calle requerida').trim().min(3, 'Calle corta')
		}),
		slug: z.string('Slug requerido').trim().min(3, 'Slug muy corto'),
		extraNota: z.string().min(2, 'Nota corta').optional(),
		archivos: z
			.array(z.file('Archivo inválido').mime(['image/png'], 'Solo PNG').max(2048, 'Máximo 2 KB'))
			.max(3, 'Máximo 3 archivos')
			.optional()
	});

	const schema = untrack(() => (engine === 'zod' ? zodSchema : valibotSchema));
	const initialMaxTotalBytes = untrack(() => maxTotalBytes);
	const slugCheckFn = untrack(() => onSlugCheck);

	const ctrl = svexValid(schema, {
		validateOn: () => mode,
		debounce: () => debounceMs,
		maxTotalBytes: initialMaxTotalBytes,
		maxTotalBytesMessage: 'Presupuesto excedido',
		resetOnSuccess: false,
		initial: {
			nombre: '',
			prioridad: 'media',
			acepta: true,
			rol: 'editor',
			tags: ['svelte'],
			direccion: { calle: 'Av. Central 10' },
			slug: 'valido-ok'
		},
		fieldValidators: slugCheckFn
			? {
					slug: (val, { signal }) => slugCheckFn(typeof val === 'string' ? val : '', signal)
				}
			: undefined
	});

	async function runFullValidate() {
		const res = await ctrl.validate();
		lastSubmitResult = res.ok ? 'validate:ok' : `validate:err:${res.issues.length}`;
	}

	async function runPartialSlugValidate() {
		const res = await ctrl.validate(['slug']);
		lastPartialResult = res.ok ? 'partial:ok' : `partial:err:${res.issues[0]?.message ?? ''}`;
	}

	async function runSubmit() {
		const res = await ctrl.submit();
		lastSubmitResult = res.ok ? 'submit:ok' : `submit:err:${res.error.message}`;
	}
</script>

<!-- NOTA: 0 etiquetas <form> en todo el componente -->
<div data-testid="standalone-root">
	<div data-testid="mode-controls">
		<button type="button" data-testid="set-live" onclick={() => (mode = 'live')}>live</button>
		<button type="button" data-testid="set-auto" onclick={() => (mode = 'auto')}>auto</button>
		<button type="button" data-testid="set-blur" onclick={() => (mode = 'blur')}>blur</button>
		<button type="button" data-testid="set-submit" onclick={() => (mode = 'submit')}>submit</button>
		<button type="button" data-testid="set-debounce-0" onclick={() => (debounceMs = 0)}>0ms</button>
		<button type="button" data-testid="set-debounce-200" onclick={() => (debounceMs = 200)}>
			200ms
		</button>
		<button type="button" data-testid="toggle-extra" onclick={() => (showExtra = !showExtra)}>
			toggle-extra
		</button>
	</div>

	<input {...ctrl.field('nombre')} type="text" data-testid="in-nombre" />
	{#if ctrl.errors.nombre}<span data-testid="err-nombre">{ctrl.errors.nombre}</span>{/if}

	<input {...ctrl.field('precio')} type="number" step="0.01" data-testid="in-precio" />
	{#if ctrl.errors.precio}<span data-testid="err-precio">{ctrl.errors.precio}</span>{/if}

	<select {...ctrl.field('prioridad')} data-testid="in-prioridad">
		<option value="">(inválida)</option>
		<option value="alta">Alta</option>
		<option value="media">Media</option>
		<option value="baja">Baja</option>
	</select>
	{#if ctrl.errors.prioridad}<span data-testid="err-prioridad">{ctrl.errors.prioridad}</span>{/if}

	<input {...ctrl.field('acepta')} type="checkbox" data-testid="in-acepta" />
	{#if ctrl.errors.acepta}<span data-testid="err-acepta">{ctrl.errors.acepta}</span>{/if}

	<input {...ctrl.field('rol', 'admin')} type="radio" data-testid="in-rol-admin" />
	<input {...ctrl.field('rol', 'editor')} type="radio" data-testid="in-rol-editor" />

	<input {...ctrl.field('tags')} type="checkbox" value="svelte" data-testid="in-tag-svelte" />
	<input {...ctrl.field('tags')} type="checkbox" value="convex" data-testid="in-tag-convex" />
	{#if ctrl.errors.tags}<span data-testid="err-tags">{ctrl.errors.tags}</span>{/if}

	<input {...ctrl.field('direccion.calle')} type="text" data-testid="in-calle" />
	{#if ctrl.errors['direccion.calle']}
		<span data-testid="err-calle">{ctrl.errors['direccion.calle']}</span>
	{/if}

	<input {...ctrl.field('slug')} type="text" data-testid="in-slug" />
	{#if ctrl.errors.slug}<span data-testid="err-slug">{ctrl.errors.slug}</span>{/if}

	{#if showExtra}
		<textarea {...ctrl.field('extraNota')} data-testid="in-extra"></textarea>
		{#if ctrl.errors.extraNota}<span data-testid="err-extra">{ctrl.errors.extraNota}</span>{/if}
	{/if}

	<input {...ctrl.field('archivos')} type="file" multiple data-testid="in-archivos" />
	{#if ctrl.errors.archivos}<span data-testid="err-archivos">{ctrl.errors.archivos}</span>{/if}
	{#if ctrl.errors.$form}<span data-testid="err-form">{ctrl.errors.$form}</span>{/if}

	{#each ctrl.files('archivos') as f, idx (f.key)}
		<button type="button" data-testid="remove-file-{idx}" onclick={f.remove}>
			Quitar {f.name}
		</button>
	{/each}

	<button type="button" data-testid="btn-validate" onclick={runFullValidate}>Validar</button>
	<button type="button" data-testid="btn-validate-slug" onclick={runPartialSlugValidate}>
		Validar slug
	</button>
	<button type="button" data-testid="btn-submit" onclick={runSubmit}>Enviar</button>
	<button type="button" data-testid="btn-reset" onclick={() => ctrl.reset()}>Reset</button>

	<output data-testid="state-dirty">{ctrl.dirty ? 'true' : 'false'}</output>
	<output data-testid="state-valid">{ctrl.valid ? 'true' : 'false'}</output>
	<output data-testid="state-submitted">{ctrl.submitted ? 'true' : 'false'}</output>
	<output data-testid="state-touched-nombre">
		{ctrl.touchedFields.nombre ? 'true' : 'false'}
	</output>
	<output data-testid="state-result">{lastSubmitResult}</output>
	<output data-testid="state-partial">{lastPartialResult}</output>
</div>
