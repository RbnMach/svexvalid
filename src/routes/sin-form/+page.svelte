<script lang="ts">
	import { onMount } from 'svelte';
	import { useQuery } from 'convex-svelte';
	import { z } from 'zod';
	import { svexValid, svexMutation, type SvexValidateMode } from '#lib';
	import { api } from '../../convex/_generated/api.js';
	import { medioValibotSchema, notaValibotSchema } from '../../convex/validators/index.js';
	import FileDropzone from '../_components/FileDropzone.svelte';
	import FlipCard from '../_components/FlipCard.svelte';
	import Icon from '../_components/Icon.svelte';
	import ModeSelector from '../_components/ModeSelector.svelte';
	import StateBar from '../_components/StateBar.svelte';
	import {
		mediosClientTabs,
		mediosServerTabs,
		notasClientTabs,
		notasServerTabs,
		zodLocalClientTabs,
		zodLocalSchemaTabs
	} from '../_components/codeExamples.js';
	import type { InspectorEvent } from '../_components/inspector.js';

	const notasQuery = useQuery(api.test_notas.listar, {});
	const mediosQuery = useQuery(api.test_medios.listar, {});
	const eliminarNota = svexMutation(api.test_notas.eliminar);
	const eliminarMedio = svexMutation(api.test_medios.eliminar);

	type ScenarioTab = 'notas' | 'instant' | 'zod';
	let activeScenario = $state<ScenarioTab>('notas');

	let formTagCount = $state(0);
	onMount(() => {
		formTagCount = document.querySelectorAll('form').length;
	});

	// --- Escenario 1: Controles sueltos en <div> + Convex (tabla test_notas) ---
	let notasMode = $state<SvexValidateMode>('auto');
	let notasDebounce = $state(300);
	let notasClientFlipped = $state(false);
	let notasServerFlipped = $state(false);
	let notasEvSeq = 0;
	let notasEvents = $state<InspectorEvent[]>([]);

	function logNota(kind: InspectorEvent['kind'], text: string) {
		const time = new Date().toLocaleTimeString('es-ES', {
			hour12: false,
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
		notasEvents = [{ id: ++notasEvSeq, time, kind, text }, ...notasEvents].slice(0, 6);
	}

	const nota = svexValid(notaValibotSchema, api.test_notas.crear, {
		validateOn: () => notasMode,
		debounce: () => notasDebounce,
		initial: { categoria: 'idea' },
		uploadPurpose: 'sin-form-nota',
		onFileUploaded: (_storageId, file) => {
			logNota('info', `Subido "${file.name}" sin etiqueta <form>`);
		},
		onSuccess(res) {
			if (res && '__svex' in res && res.__svex === 'message') {
				logNota('success', res.text);
			}
		},
		onError(err) {
			logNota('warn', `${err.type}: ${err.message}`);
		}
	});

	async function validarTodasNotas() {
		const res = await nota.validate();
		logNota(
			res.ok ? 'success' : 'warn',
			res.ok ? 'nota.validate() → todo válido' : `nota.validate() → ${res.issues.length} error(es)`
		);
	}

	async function validarSoloTitulo() {
		const res = await nota.validate(['titulo']);
		logNota(
			res.ok ? 'success' : 'warn',
			res.ok
				? 'nota.validate(["titulo"]) → válido'
				: `nota.validate(["titulo"]) → ${res.issues[0]?.message ?? 'inválido'}`
		);
	}

	// --- Escenario 2: Subida instantánea en onchange sin botón (tabla test_medios) ---
	let instantClientFlipped = $state(false);
	let instantServerFlipped = $state(false);
	let lastInstantName = $state<string | null>(null);
	let pickedInstantFileName = $state<string | null>(null);
	let instantEvSeq = 0;
	let instantEvents = $state<InspectorEvent[]>([]);

	function logInstant(kind: InspectorEvent['kind'], text: string) {
		const time = new Date().toLocaleTimeString('es-ES', {
			hour12: false,
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
		instantEvents = [{ id: ++instantEvSeq, time, kind, text }, ...instantEvents].slice(0, 6);
	}

	const instant = svexValid(medioValibotSchema, api.test_medios.subir, {
		initial: { nombre: 'Captura rápida' },
		uploadPurpose: 'instant-medio',
		beforeSubmit(values) {
			const stamp = new Date().toLocaleTimeString('es-ES', { hour12: false });
			return {
				...values,
				nombre: pickedInstantFileName ? `${pickedInstantFileName} (${stamp})` : `Imagen ${stamp}`
			};
		},
		onFileUploaded: (_storageId, file) => {
			logInstant('info', `Subido "${file.name}" en onchange`);
		},
		onSuccess(_res, ctx) {
			lastInstantName = 'Imagen validada y guardada en Convex Storage';
			logInstant('success', lastInstantName);
			ctx.reset({ nombre: 'Captura rápida' });
		},
		onError(err) {
			logInstant('warn', `${err.type}: ${err.message}`);
		}
	});

	// --- Escenario 3: Validación pura en cliente con Zod v4 (sin Convex) ---
	const filtroZodSchema = z.object({
		busqueda: z.string().trim().min(3, 'Escribe al menos 3 caracteres'),
		minPrecio: z.number('Ingresa un precio mínimo').min(1, 'Debe ser al menos 1'),
		prioridad: z.enum(['alta', 'media', 'baja'], 'Elige una prioridad válida'),
		soloDisponibles: z.boolean(),
		orden: z.enum(['recientes', 'precio_asc', 'precio_desc'], 'Elige un orden')
	});

	const CATALOGO_LOCAL = [
		{ id: 'c1', nombre: 'Monitor 27" 4K USB-C', precio: 349, prioridad: 'alta', disponible: true },
		{
			id: 'c2',
			nombre: 'Monitor 24" IPS Oficina',
			precio: 179,
			prioridad: 'media',
			disponible: true
		},
		{ id: 'c3', nombre: 'Teclado Mecánico 75%', precio: 119, prioridad: 'alta', disponible: true },
		{ id: 'c4', nombre: 'Mouse Ergonómico Pro', precio: 59, prioridad: 'media', disponible: false },
		{ id: 'c5', nombre: 'Hub USB-C 8 en 1', precio: 39, prioridad: 'baja', disponible: true },
		{
			id: 'c6',
			nombre: 'Brazo articulado monitor',
			precio: 69,
			prioridad: 'alta',
			disponible: true
		}
	] as const;

	let pureMode = $state<SvexValidateMode>('live');
	let pureDebounce = $state(150);
	let pureClientFlipped = $state(false);
	let pureServerFlipped = $state(false);
	let pureOutput = $state<z.infer<typeof filtroZodSchema> | null>(null);

	const pure = svexValid(filtroZodSchema, {
		validateOn: () => pureMode,
		debounce: () => pureDebounce,
		initial: {
			busqueda: '',
			prioridad: 'media',
			soloDisponibles: true,
			orden: 'recientes'
		},
		resetOnSuccess: false,
		onSuccess(validData) {
			pureOutput = validData;
		}
	});

	async function aplicarFiltroPuro() {
		const res = await pure.submit();
		if (!res.ok) pureOutput = null;
	}

	const catalogoFiltrado = $derived.by(() => {
		const f = pureOutput;
		let rows = [...CATALOGO_LOCAL];
		if (f) {
			const q = f.busqueda.toLowerCase();
			rows = rows.filter(
				(item) =>
					item.nombre.toLowerCase().includes(q) &&
					item.precio >= f.minPrecio &&
					(!f.soloDisponibles || item.disponible)
			);
			if (f.orden === 'precio_asc') rows.sort((a, b) => a.precio - b.precio);
			if (f.orden === 'precio_desc') rows.sort((a, b) => b.precio - a.precio);
		}
		return rows;
	});

	const scenarioMeta: ReadonlyArray<{ id: ScenarioTab; title: string; summary: string }> = [
		{
			id: 'notas',
			title: '1. Controles sueltos + Convex',
			summary:
				'Inputs, select, textarea y archivo dentro de un <div> sin etiqueta <form>. Soporta los 4 modos, validate(["titulo"]) parcial y persistencia en la tabla test_notas.'
		},
		{
			id: 'instant',
			title: '2. Subida instantánea',
			summary:
				'Al elegir una imagen en onchange, valida MIME y tamaño en cliente y dispara submit() automáticamente hacia Convex Storage (tabla test_medios), sin botón Guardar.'
		},
		{
			id: 'zod',
			title: '3. Solo cliente (Zod v4)',
			summary:
				'Usa svexValid(zodSchema) sin mutación de servidor para filtros reactivos o formularios locales con texto, número, <select>, checkbox y radio.'
		}
	];

	const currentScenario = $derived(
		scenarioMeta.find((s) => s.id === activeScenario) ?? scenarioMeta[0]
	);

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}
</script>

<!-- NOTA: 0 etiquetas <form> en toda esta ruta -->
<div class="space-y-4">
	<!-- Cabecera + insignia de 0 <form> -->
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div class="max-w-2xl">
			<h1 class="text-[20px] font-medium tracking-[-0.02em] text-(--ink-primary)">
				Controles sueltos sin &lt;form&gt;
			</h1>
			<p class="mt-0.5 text-[13px] text-(--ink-secondary)">
				Elige un escenario para probar <code>&#123;...field(...)&#125;</code> fuera de
				<code>&lt;form&gt;</code>. Cada ejemplo tiene su propia tabla en vivo y código
				cliente/servidor al voltear la tarjeta.
			</p>
		</div>

		<div
			data-testid="form-count-badge"
			class="flex h-8 items-center gap-2 rounded-lg border border-(--line) bg-(--bg-surface) px-3 text-xs"
		>
			<span class="text-(--ink-muted)">&lt;form&gt; en DOM</span>
			<span class="font-mono font-semibold text-(--ok-ink) tabular-nums">
				{formTagCount}
			</span>
		</div>
	</div>

	<!-- Selector limpio de escenarios (evita amontonar 3 demos distintas en la misma pantalla) -->
	<div class="wb-panel overflow-hidden">
		<div
			role="tablist"
			aria-label="Escenarios sin form"
			class="flex flex-wrap gap-1 border-b border-(--line) bg-(--bg-subtle) p-1.5"
		>
			{#each scenarioMeta as tab (tab.id)}
				{@const active = activeScenario === tab.id}
				<button
					type="button"
					role="tab"
					aria-selected={active}
					data-testid="tab-sf-{tab.id}"
					onclick={() => (activeScenario = tab.id)}
					class="h-8 cursor-pointer rounded-md px-3.5 text-xs font-medium transition-colors {active
						? 'bg-(--bg-surface) text-(--ink-primary) shadow-(--shadow-sm) ring-1 ring-(--line)'
						: 'text-(--ink-secondary) hover:text-(--ink-primary)'}"
				>
					{tab.title}
				</button>
			{/each}
		</div>
		<p class="px-4 py-2.5 text-xs text-(--ink-secondary)">
			<span class="font-medium text-(--ink-primary)">Qué demuestra:</span>
			{currentScenario.summary}
		</p>
	</div>

	<!-- ESCENARIO 1: Controles sueltos + Convex (test_notas) -->
	{#if activeScenario === 'notas'}
		<ModeSelector
			bind:mode={notasMode}
			bind:debounceMs={notasDebounce}
			prefix="sf-mode"
			onModeChange={(next) => logNota('info', `Modo en controles sueltos: "${next}"`)}
		/>

		<StateBar
			valid={nota.valid}
			dirty={nota.dirty}
			submitted={nota.submitted}
			pending={nota.pending}
			uploading={nota.uploading}
			dirtyFields={nota.dirtyFields}
			touchedFields={nota.touchedFields}
			errors={nota.errors.all}
			dataSnapshot={nota.data}
			events={notasEvents}
			testIdPrefix="sf-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Nueva nota (<div>)"
				badge="api.test_notas.crear"
				frontLabel="Controles"
				backLabel="Cliente"
				codeTitle="Cliente · Controles sin <form>"
				codeTabs={notasClientTabs}
				bind:flipped={notasClientFlipped}
				testIdPrefix="sf-notas-client"
				class="xl:col-span-5"
			>
				<div class="space-y-4 p-5">
					<div class="grid gap-3.5 sm:grid-cols-12">
						<div class="sm:col-span-8">
							<label for="sf-titulo" class="wb-label">Título</label>
							<input
								id="sf-titulo"
								{...nota.field('titulo')}
								type="text"
								placeholder="Escribe 'ab' y prueba blur o debounce"
								aria-describedby={nota.errors.titulo ? 'sf-titulo-err' : undefined}
								data-testid="sf-titulo"
								class="wb-input"
							/>
							{#if nota.errors.titulo}
								<p id="sf-titulo-err" data-testid="sf-error-titulo" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{nota.errors.titulo}</span>
								</p>
							{:else}
								<p class="wb-hint">Mín. 3 caracteres · prueba validate(["titulo"])</p>
							{/if}
						</div>

						<div class="sm:col-span-4">
							<label for="sf-categoria" class="wb-label">Categoría</label>
							<select
								id="sf-categoria"
								{...nota.field('categoria')}
								data-testid="sf-categoria"
								class="wb-input"
							>
								<option value="idea">Idea</option>
								<option value="bug">Bug</option>
								<option value="doc">Doc</option>
							</select>
						</div>
					</div>

					<div>
						<label for="sf-detalle" class="wb-label">Detalle (opcional)</label>
						<textarea
							id="sf-detalle"
							{...nota.field('detalle')}
							rows="2"
							placeholder="Contexto breve de la nota..."
							data-testid="sf-detalle"
							class="wb-textarea"></textarea>
						{#if nota.errors.detalle}
							<p data-testid="sf-error-detalle" class="wb-error">
								<Icon name="alert" size={14} />
								<span>{nota.errors.detalle}</span>
							</p>
						{/if}
					</div>

					<FileDropzone
						id="sf-files"
						label="Imagen adjunta opcional (valida al instante)"
						hint="JPG, PNG o WebP · máx. 5 MB"
						multiple={false}
						fieldProps={nota.field('adjuntoId')}
						files={nota.files('adjuntoId')}
						error={nota.errors.adjuntoId}
						uploading={nota.uploading}
						progress={nota.progress()}
						onAbort={nota.abortUpload}
						inputTestId="sf-files"
						errorTestId="sf-error-files"
						itemTestId="sf-file-item"
						removeTestId="sf-file-remove"
					/>

					<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
						<button
							type="button"
							data-testid="sf-submit"
							disabled={nota.pending}
							onclick={() => void nota.submit()}
							class="wb-btn wb-btn-primary"
						>
							{#if nota.uploading}
								Subiendo {nota.progress().percent}%
							{:else if nota.pending}
								Guardando...
							{:else}
								Guardar nota
							{/if}
						</button>
						<button
							type="button"
							data-testid="sf-validate"
							onclick={validarTodasNotas}
							class="wb-btn wb-btn-secondary"
						>
							Validar todo
						</button>
						<button
							type="button"
							data-testid="sf-validate-titulo"
							onclick={validarSoloTitulo}
							class="wb-btn wb-btn-secondary"
						>
							Solo título
						</button>
						<button
							type="button"
							data-testid="sf-reset"
							onclick={() => {
								nota.reset({ categoria: 'idea' });
								logNota('info', 'Controles sueltos restablecidos');
							}}
							class="wb-btn wb-btn-ghost"
						>
							Resetear
						</button>
					</div>
				</div>
			</FlipCard>

			<FlipCard
				title="Notas en Convex ({notasQuery.data?.length ?? 0})"
				badge="test_notas"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_notas.ts)"
				codeTabs={notasServerTabs}
				bind:flipped={notasServerFlipped}
				testIdPrefix="sf-notas-server"
				class="xl:col-span-7"
			>
				{#if notasQuery.isLoading}
					<div
						class="flex flex-1 items-center justify-center px-6 py-12 text-xs text-(--ink-muted)"
					>
						Sincronizando notas desde Convex...
					</div>
				{:else if (notasQuery.data?.length ?? 0) === 0}
					<div class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
						<p class="text-sm font-medium text-(--ink-primary)">No hay notas registradas</p>
						<p class="mt-1 text-xs text-(--ink-secondary)">
							Guarda una nota a la izquierda usando <code>nota.submit()</code> sin etiqueta
							<code>&lt;form&gt;</code>.
						</p>
					</div>
				{:else}
					<div data-testid="notas-list" class="max-h-117.5 flex-1 overflow-y-auto">
						<table class="w-full border-collapse text-left text-[13px]">
							<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
								<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
									<th class="px-4 py-2.5 font-medium">Nota</th>
									<th class="w-24 px-3 py-2.5 font-medium">Categoría</th>
									<th class="w-24 px-4 py-2.5 text-right font-medium">Acción</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-(--line)">
								{#each notasQuery.data ?? [] as item (item._id)}
									{@const del = eliminarNota.for(item._id)}
									<tr class="transition-colors hover:bg-(--bg-subtle)">
										<td class="px-4 py-2.5">
											<div class="flex items-start gap-3">
												{#if item.adjuntoUrl}
													<img
														src={item.adjuntoUrl}
														alt={item.titulo}
														class="mt-0.5 h-8 w-8 shrink-0 rounded-md border border-(--line) object-cover"
													/>
												{:else}
													<div
														class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-(--line) bg-(--bg-subtle) text-(--ink-muted)"
													>
														<Icon name="file" size={14} />
													</div>
												{/if}
												<div class="min-w-0">
													<p class="font-medium text-(--ink-primary)">{item.titulo}</p>
													{#if item.detalle}
														<p class="mt-0.5 text-xs text-(--ink-secondary)">{item.detalle}</p>
													{/if}
												</div>
											</div>
										</td>
										<td class="px-3 py-2.5">
											<span
												class="rounded px-2 py-0.5 font-mono text-[11px] font-medium {item.categoria ===
												'bug'
													? 'bg-(--err-bg) text-(--err-ink)'
													: item.categoria === 'idea'
														? 'bg-(--accent-soft) text-(--accent)'
														: 'bg-(--bg-subtle) text-(--ink-secondary) ring-1 ring-(--line)'}"
											>
												{item.categoria}
											</span>
										</td>
										<td class="px-4 py-2.5 text-right">
											<button
												type="button"
												data-testid="del-nota-{item.titulo}"
												disabled={del.pending}
												onclick={() => del.run({ id: item._id })}
												class="wb-btn wb-btn-danger wb-btn-sm"
											>
												<Icon name="trash" size={13} />
												<span>{del.pending ? '...' : 'Eliminar'}</span>
											</button>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</FlipCard>
		</div>

		<!-- ESCENARIO 2: Subida instantánea sin botón (test_medios) -->
	{:else if activeScenario === 'instant'}
		<StateBar
			valid={instant.valid}
			dirty={instant.dirty}
			submitted={instant.submitted}
			pending={instant.pending}
			uploading={instant.uploading}
			dirtyFields={instant.dirtyFields}
			touchedFields={instant.touchedFields}
			errors={instant.errors.all}
			dataSnapshot={instant.data}
			events={instantEvents}
			testIdPrefix="instant-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Subida inmediata en onchange"
				badge="api.test_medios.subir"
				frontLabel="Dropzone"
				backLabel="Cliente"
				codeTitle="Cliente · Subida instantánea"
				codeTabs={mediosClientTabs}
				bind:flipped={instantClientFlipped}
				testIdPrefix="sf-medios-client"
				class="xl:col-span-5"
			>
				<div class="space-y-4 p-5">
					<FileDropzone
						id="instant-file"
						label="Elige o arrastra una imagen (se sube al instante)"
						hint="Un .txt se rechaza en cliente antes de subir; un PNG/JPG va directo a Convex Storage"
						multiple={false}
						fieldProps={instant.field('archivoId')}
						files={instant.files('archivoId')}
						error={instant.errors.archivoId}
						uploading={instant.uploading}
						progress={instant.progress()}
						onAbort={instant.abortUpload}
						onFileChange={() => {
							lastInstantName = null;
							pickedInstantFileName = instant.files('archivoId')[0]?.name ?? null;
							void instant.submit();
						}}
						inputTestId="instant-file-input"
						errorTestId="instant-error"
					/>

					{#if lastInstantName}
						<div
							data-testid="instant-success"
							class="flex items-center gap-2 rounded-lg border border-(--ok-border) bg-(--ok-bg) px-3.5 py-2.5 text-xs text-(--ok-ink)"
						>
							<Icon name="check" size={14} />
							<span>{lastInstantName}</span>
						</div>
					{/if}

					<div
						class="rounded-lg border border-(--line) bg-(--bg-subtle) p-3.5 text-xs text-(--ink-secondary)"
					>
						<p class="font-medium text-(--ink-primary)">Cómo funciona</p>
						<p class="mt-1 leading-relaxed">
							No existe botón «Guardar» ni etiqueta <code>&lt;form&gt;</code>. Al dispararse
							<code>onchange</code>, <code>svexValid</code> valida el archivo con
							<code>medioValibotSchema</code>, solicita la URL firmada a Convex, sube el binario y
							ejecuta <code>api.test_medios.subir</code>.
						</p>
					</div>
				</div>
			</FlipCard>

			<FlipCard
				title="Medios en Convex Storage ({mediosQuery.data?.length ?? 0})"
				badge="test_medios"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_medios.ts)"
				codeTabs={mediosServerTabs}
				bind:flipped={instantServerFlipped}
				testIdPrefix="sf-medios-server"
				class="xl:col-span-7"
			>
				{#if mediosQuery.isLoading}
					<div
						class="flex flex-1 items-center justify-center px-6 py-12 text-xs text-(--ink-muted)"
					>
						Sincronizando archivos desde Convex...
					</div>
				{:else if (mediosQuery.data?.length ?? 0) === 0}
					<div class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
						<p class="text-sm font-medium text-(--ink-primary)">
							Todavía no hay archivos en la galería
						</p>
						<p class="mt-1 text-xs text-(--ink-secondary)">
							Selecciona cualquier imagen PNG, JPG o WebP a la izquierda y aparecerá aquí al
							instante.
						</p>
					</div>
				{:else}
					<div data-testid="medios-list" class="max-h-112.5 flex-1 overflow-y-auto">
						<table class="w-full border-collapse text-left text-[13px]">
							<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
								<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
									<th class="px-4 py-2.5 font-medium">Archivo</th>
									<th class="w-28 px-3 py-2.5 font-medium">MIME</th>
									<th class="w-24 px-3 py-2.5 text-right font-medium">Tamaño</th>
									<th class="w-24 px-4 py-2.5 text-right font-medium">Acción</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-(--line)">
								{#each mediosQuery.data ?? [] as item (item._id)}
									{@const del = eliminarMedio.for(item._id)}
									<tr data-testid="medio-row" class="transition-colors hover:bg-(--bg-subtle)">
										<td class="px-4 py-2.5">
											<div class="flex items-center gap-3">
												{#if item.url}
													<img
														src={item.url}
														alt={item.nombre}
														class="h-9 w-9 shrink-0 rounded-md border border-(--line) object-cover"
													/>
												{:else}
													<div
														class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-(--line) bg-(--bg-subtle)"
													>
														<Icon name="image" size={14} />
													</div>
												{/if}
												<span class="font-medium text-(--ink-primary)">{item.nombre}</span>
											</div>
										</td>
										<td class="px-3 py-2.5 font-mono text-xs text-(--ink-secondary)">
											{item.contentType ?? '—'}
										</td>
										<td
											class="px-3 py-2.5 text-right font-mono text-xs text-(--ink-secondary) tabular-nums"
										>
											{formatBytes(item.size)}
										</td>
										<td class="px-4 py-2.5 text-right">
											<button
												type="button"
												data-testid="del-medio-{item.nombre}"
												disabled={del.pending}
												onclick={() => del.run({ id: item._id })}
												class="wb-btn wb-btn-danger wb-btn-sm"
											>
												<Icon name="trash" size={13} />
												<span>{del.pending ? '...' : 'Eliminar'}</span>
											</button>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</FlipCard>
		</div>

		<!-- ESCENARIO 3: Validación pura con Zod v4 (sin Convex) -->
	{:else}
		<ModeSelector bind:mode={pureMode} bind:debounceMs={pureDebounce} prefix="pure-mode" />

		<StateBar
			valid={pure.valid}
			dirty={pure.dirty}
			submitted={pure.submitted}
			dirtyFields={pure.dirtyFields}
			touchedFields={pure.touchedFields}
			errors={pure.errors.all}
			dataSnapshot={pure.data}
			testIdPrefix="pure-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Filtro local con Zod v4"
				badge="solo cliente"
				frontLabel="Controles"
				backLabel="Cliente"
				codeTitle="Cliente · svexValid(zodSchema)"
				codeTabs={zodLocalClientTabs}
				bind:flipped={pureClientFlipped}
				testIdPrefix="sf-zod-client"
				class="xl:col-span-5"
			>
				<div class="space-y-4 p-5">
					<div class="grid gap-3.5 sm:grid-cols-2">
						<div>
							<label for="pure-busqueda" class="wb-label">Búsqueda</label>
							<input
								id="pure-busqueda"
								{...pure.field('busqueda')}
								type="text"
								placeholder="Monitor"
								aria-describedby={pure.errors.busqueda ? 'pure-busq-err' : undefined}
								data-testid="pure-busqueda"
								class="wb-input"
							/>
							{#if pure.errors.busqueda}
								<p id="pure-busq-err" data-testid="pure-err-busqueda" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{pure.errors.busqueda}</span>
								</p>
							{/if}
						</div>

						<div>
							<label for="pure-precio" class="wb-label">Precio mínimo</label>
							<input
								id="pure-precio"
								{...pure.field('minPrecio')}
								type="number"
								placeholder="15"
								aria-describedby={pure.errors.minPrecio ? 'pure-precio-err' : undefined}
								data-testid="pure-precio"
								class="wb-input tabular-nums"
							/>
							{#if pure.errors.minPrecio}
								<p id="pure-precio-err" data-testid="pure-err-precio" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{pure.errors.minPrecio}</span>
								</p>
							{/if}
						</div>

						<div>
							<label for="pure-prioridad" class="wb-label">Prioridad</label>
							<select
								id="pure-prioridad"
								{...pure.field('prioridad')}
								data-testid="pure-prioridad"
								class="wb-input"
							>
								<option value="alta">Alta</option>
								<option value="media">Media</option>
								<option value="baja">Baja</option>
							</select>
						</div>

						<div>
							<span class="wb-label">Orden</span>
							<div class="flex h-9 flex-wrap items-center gap-3 text-xs text-(--ink-primary)">
								<label class="inline-flex cursor-pointer items-center gap-1.5">
									<input {...pure.field('orden', 'recientes')} type="radio" />
									<span>Recientes</span>
								</label>
								<label class="inline-flex cursor-pointer items-center gap-1.5">
									<input {...pure.field('orden', 'precio_asc')} type="radio" />
									<span>Menor</span>
								</label>
								<label class="inline-flex cursor-pointer items-center gap-1.5">
									<input {...pure.field('orden', 'precio_desc')} type="radio" />
									<span>Mayor</span>
								</label>
							</div>
						</div>
					</div>

					<label class="inline-flex cursor-pointer items-center gap-2 text-xs text-(--ink-primary)">
						<input
							{...pure.field('soloDisponibles')}
							type="checkbox"
							data-testid="pure-disponibles"
							class="h-4 w-4 rounded"
						/>
						<span>Solo disponibles en stock</span>
					</label>

					<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
						<button
							type="button"
							data-testid="pure-submit"
							onclick={aplicarFiltroPuro}
							class="wb-btn wb-btn-primary"
						>
							Aplicar filtro Zod
						</button>
						<button
							type="button"
							onclick={() => {
								pure.reset();
								pureOutput = null;
							}}
							class="wb-btn wb-btn-secondary"
						>
							Resetear
						</button>
					</div>
				</div>
			</FlipCard>

			<FlipCard
				title="Catálogo local filtrado"
				badge="{catalogoFiltrado.length} de {CATALOGO_LOCAL.length}"
				frontLabel="Tabla"
				backLabel="Schema Zod"
				codeTitle="Schema Zod v4 · Tipado inferido sin backend"
				codeTabs={zodLocalSchemaTabs}
				bind:flipped={pureServerFlipped}
				testIdPrefix="sf-zod-server"
				class="xl:col-span-7"
			>
				<div class="flex flex-1 flex-col">
					{#if pureOutput}
						<div
							data-testid="pure-result"
							class="border-b border-(--ok-border) bg-(--ok-bg) px-4 py-2.5 text-xs text-(--ok-ink)"
						>
							<span class="font-medium">Filtro validado por Zod v4:</span>
							<code class="ml-2 font-mono text-[11px]">{JSON.stringify(pureOutput)}</code>
						</div>
					{/if}

					<div class="flex-1 overflow-y-auto">
						<table class="w-full border-collapse text-left text-[13px]">
							<thead class="bg-(--bg-subtle)">
								<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
									<th class="px-4 py-2.5 font-medium">Artículo</th>
									<th class="w-24 px-3 py-2.5 text-right font-medium">Precio</th>
									<th class="w-24 px-3 py-2.5 font-medium">Prioridad</th>
									<th class="w-28 px-4 py-2.5 text-right font-medium">Stock</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-(--line)">
								{#if catalogoFiltrado.length === 0}
									<tr>
										<td colspan="4" class="px-4 py-10 text-center text-xs text-(--ink-muted)">
											Ningún artículo coincide con el filtro actual.
										</td>
									</tr>
								{:else}
									{#each catalogoFiltrado as row (row.id)}
										<tr class="hover:bg-(--bg-subtle)">
											<td class="px-4 py-2.5 font-medium text-(--ink-primary)">
												{row.nombre}
											</td>
											<td class="px-3 py-2.5 text-right font-mono tabular-nums">
												${row.precio.toFixed(2)}
											</td>
											<td class="px-3 py-2.5 font-mono text-xs text-(--ink-secondary)">
												{row.prioridad}
											</td>
											<td class="px-4 py-2.5 text-right text-xs">
												<span
													class="font-medium {row.disponible
														? 'text-(--ok-ink)'
														: 'text-(--ink-muted)'}"
												>
													{row.disponible ? 'Disponible' : 'Agotado'}
												</span>
											</td>
										</tr>
									{/each}
								{/if}
							</tbody>
						</table>
					</div>
				</div>
			</FlipCard>
		</div>
	{/if}
</div>
