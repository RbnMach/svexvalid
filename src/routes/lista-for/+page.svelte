<script lang="ts">
	import { useConvexClient, useQuery } from 'convex-svelte';
	import { svexValid, svexMutation } from '#lib';
	import { api } from '../../convex/_generated/api.js';
	import {
		perfilValibotSchema,
		productoValibotSchema,
		tareaZodSchema
	} from '../../convex/validators/index.js';
	import FileDropzone from '../_components/FileDropzone.svelte';
	import FlipCard from '../_components/FlipCard.svelte';
	import Icon from '../_components/Icon.svelte';
	import StateBar from '../_components/StateBar.svelte';
	import {
		archivosEditServerTabs,
		forListClientTabs,
		homeServerTabs,
		perfilClientTabs,
		perfilServerTabs,
		realtimeClientTabs,
		tareasClientTabs,
		tareasServerTabs
	} from '../_components/codeExamples.js';

	const convexClient = useConvexClient();
	const productosQuery = useQuery(api.test_productos.listar, {});
	const tareasQuery = useQuery(api.test_tareas.listar, {});
	const perfilesQuery = useQuery(api.test_perfiles.listar, {});

	type ScenarioTab = 'realtime' | 'for' | 'tareas' | 'perfil';
	let activeTab = $state<ScenarioTab>('realtime');

	let rtClientFlipped = $state(false);
	let rtServerFlipped = $state(false);
	let forClientFlipped = $state(false);
	let forServerFlipped = $state(false);
	let tareasClientFlipped = $state(false);
	let tareasServerFlipped = $state(false);
	let perfilClientFlipped = $state(false);
	let perfilServerFlipped = $state(false);

	// --- ESCENARIO 1: Editor en tiempo real (initial: () => doc + hasServerUpdate) ---
	let selectedProductId = $state<string | null>(null);
	const selectedProducto = $derived.by(() => {
		const list = productosQuery.data ?? [];
		if (list.length === 0) return null;
		if (selectedProductId) {
			const match = list.find((item) => item._id === selectedProductId);
			if (match) return match;
		}
		return list[0];
	});

	const realtimeEditor = svexValid(productoValibotSchema, api.test_productos.editar, {
		initial: () =>
			selectedProducto
				? {
						nombre: selectedProducto.nombre,
						precio: selectedProducto.precio
					}
				: undefined,
		extra: () =>
			selectedProducto
				? { id: selectedProducto._id, imagenesIds: selectedProducto.imagenesIds }
				: undefined,
		onSuccess(_res, ctx) {
			ctx.keep();
		}
	});

	let simulatingExternal = $state(false);
	async function simularCambioExterno() {
		if (!selectedProducto) return;
		simulatingExternal = true;
		try {
			await convexClient.mutation(api.test_productos.editar, {
				id: selectedProducto._id,
				nombre: selectedProducto.nombre,
				precio: Number((selectedProducto.precio + 1).toFixed(2)),
				imagenesIds: selectedProducto.imagenesIds
			});
		} finally {
			simulatingExternal = false;
		}
	}

	function selectRealtimeProduct(item: NonNullable<typeof selectedProducto>) {
		selectedProductId = item._id;
		rtClientFlipped = false;
		realtimeEditor.load({ nombre: item.nombre, precio: item.precio });
	}

	// --- ESCENARIO 2: Edición inline en lista con .for(id) ---
	const editarProductoFila = svexValid(productoValibotSchema, api.test_productos.editar, {
		extra: () => undefined
	});
	const eliminarProducto = svexMutation(api.test_productos.eliminar);

	// --- ESCENARIO 3: Tareas CRUD con Zod v4 + svexMutation.for(id) ---
	const nuevaTarea = svexValid(tareaZodSchema, api.test_tareas.crear, {
		initial: { texto: '', prioridad: 'media', isCompleted: false }
	});
	const toggleTarea = svexMutation(api.test_tareas.toggle);
	const eliminarTarea = svexMutation(api.test_tareas.eliminar);

	// --- ESCENARIO 4: Perfiles anidados + validador async con AbortSignal ---
	let slugStatus = $state<'idle' | 'checking' | 'available' | 'taken'>('idle');
	const perfilForm = svexValid(perfilValibotSchema, api.test_perfiles.crear, {
		validateOn: 'live',
		debounce: 180,
		uploadPurpose: 'perfil-avatar',
		initial: {
			slug: '',
			nombre: '',
			edad: 25,
			rol: 'editor',
			activo: true,
			tags: ['svelte'],
			direccion: { calle: '', ciudad: '' },
			bio: ''
		},
		fieldValidators: {
			slug: async (val, { signal }) => {
				const trimmed = typeof val === 'string' ? val.trim() : '';
				if (trimmed.length < 3) {
					slugStatus = 'idle';
					return null;
				}
				slugStatus = 'checking';
				const disponible = await convexClient.query(api.test_perfiles.slugDisponible, {
					slug: trimmed
				});
				if (signal.aborted) return null;
				slugStatus = disponible ? 'available' : 'taken';
				return disponible ? null : `El slug "${trimmed}" ya está en uso en Convex`;
			}
		},
		onSuccess(_res, ctx) {
			slugStatus = 'idle';
			ctx.reset({
				slug: '',
				nombre: '',
				edad: 25,
				rol: 'editor',
				activo: true,
				tags: ['svelte'],
				direccion: { calle: '', ciudad: '' },
				bio: ''
			});
		}
	});
	const eliminarPerfil = svexMutation(api.test_perfiles.eliminar);

	const availableTags = ['svelte', 'convex', 'seguridad', 'typescript'] as const;

	const scenarioMeta: ReadonlyArray<{ id: ScenarioTab; title: string; summary: string }> = [
		{
			id: 'realtime',
			title: '1. Tiempo real (hasServerUpdate)',
			summary:
				'Cuando dirty es false, el editor sincroniza cambios externos automáticamente; si estás escribiendo, protege tu borrador y activa hasServerUpdate para decidir cuándo sincronizar.'
		},
		{
			id: 'for',
			title: '2. Edición en lista (.for)',
			summary:
				'Una única instancia svexValid + svexMutation controla múltiples filas independientes mediante .for(id). Escribe "x" en una fila y guarda para verificar que las demás no se alteran.'
		},
		{
			id: 'tareas',
			title: '3. Tareas CRUD (Zod v4)',
			summary:
				'Valida tareas con Zod v4 (sin archivos -> ConvexError atómico) y ejecuta toggle/eliminación por fila con svexMutation.for(id) sin bloquear el resto de la tabla.'
		},
		{
			id: 'perfil',
			title: '4. Anidados + Async (AbortSignal)',
			summary:
				'Combina dot-paths tipados (direccion.calle, direccion.ciudad), checkbox group, avatar único y verificación asíncrona de slug en Convex con cancelación automática AbortSignal.'
		}
	];

	const currentScenario = $derived(scenarioMeta.find((s) => s.id === activeTab) ?? scenarioMeta[0]);
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-[20px] font-medium tracking-[-0.02em] text-(--ink-primary)">
			Listas .for(), tiempo real y perfiles anidados
		</h1>
		<p class="mt-0.5 text-[13px] text-(--ink-secondary)">
			Cada pestaña aísla un patrón avanzado de <code>svexvalid</code> junto a su tabla en tiempo real
			y su código cliente/servidor al voltear cada tarjeta.
		</p>
	</div>

	<!-- Selector limpio de 4 escenarios -->
	<div class="wb-panel overflow-hidden">
		<div
			role="tablist"
			aria-label="Patrones avanzados de svexvalid"
			class="flex flex-wrap gap-1 border-b border-(--line) bg-(--bg-subtle) p-1.5"
		>
			{#each scenarioMeta as tab (tab.id)}
				{@const active = activeTab === tab.id}
				<button
					type="button"
					role="tab"
					aria-selected={active}
					data-testid="tab-lf-{tab.id}"
					onclick={() => (activeTab = tab.id)}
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

	<!-- ESCENARIO 1: Tiempo real (initial: () => doc + hasServerUpdate) -->
	{#if activeTab === 'realtime'}
		<StateBar
			valid={realtimeEditor.valid}
			dirty={realtimeEditor.dirty}
			submitted={realtimeEditor.submitted}
			pending={realtimeEditor.pending}
			hasServerUpdate={realtimeEditor.hasServerUpdate}
			dirtyFields={realtimeEditor.dirtyFields}
			touchedFields={realtimeEditor.touchedFields}
			errors={realtimeEditor.errors.all}
			dataSnapshot={realtimeEditor.data}
			testIdPrefix="rt-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Editor reactivo"
				badge={selectedProducto ? `$${selectedProducto.precio.toFixed(2)}` : undefined}
				frontLabel="Editor"
				backLabel="Cliente"
				codeTitle="Cliente · Tiempo real + hasServerUpdate"
				codeTabs={realtimeClientTabs}
				bind:flipped={rtClientFlipped}
				testIdPrefix="lf-rt-client"
				class="xl:col-span-5"
			>
				{#snippet headerExtra()}
					{#if selectedProducto}
						<button
							type="button"
							data-testid="btn-simulate-external"
							disabled={simulatingExternal}
							onclick={simularCambioExterno}
							class="wb-btn wb-btn-secondary wb-btn-sm"
						>
							<Icon name="refresh" size={13} class="text-(--ink-muted)" />
							<span>{simulatingExternal ? '...' : '+$1 externo'}</span>
						</button>
					{/if}
				{/snippet}

				<div class="space-y-4 p-5">
					{#if selectedProducto}
						{#if realtimeEditor.hasServerUpdate}
							<div
								role="status"
								data-testid="server-update-banner"
								class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--warn-border) bg-(--warn-bg) px-3.5 py-2.5 text-xs text-(--warn-ink)"
							>
								<div class="flex items-center gap-2">
									<Icon name="alert" size={14} />
									<span>
										Cambio externo en Convex (<strong class="font-mono tabular-nums">
											${selectedProducto.precio.toFixed(2)}
										</strong>). Tu borrador sigue intacto.
									</span>
								</div>
								<button
									type="button"
									data-testid="btn-sync-server"
									onclick={realtimeEditor.syncServerData}
									class="wb-btn wb-btn-primary wb-btn-sm"
								>
									Cargar cambios
								</button>
							</div>
						{/if}

						<form {...realtimeEditor.form} class="space-y-4">
							<div>
								<label for="rt-nombre" class="wb-label">Nombre</label>
								<input
									id="rt-nombre"
									{...realtimeEditor.field('nombre')}
									type="text"
									data-testid="rt-nombre"
									class="wb-input"
								/>
								{#if realtimeEditor.errors.nombre}
									<p class="wb-error">{realtimeEditor.errors.nombre}</p>
								{/if}
							</div>

							<div>
								<label for="rt-precio" class="wb-label">Precio (USD)</label>
								<input
									id="rt-precio"
									{...realtimeEditor.field('precio')}
									type="number"
									step="0.01"
									data-testid="rt-precio"
									class="wb-input tabular-nums"
								/>
								{#if realtimeEditor.errors.precio}
									<p class="wb-error">{realtimeEditor.errors.precio}</p>
								{/if}
							</div>

							<div
								class="flex flex-wrap items-center justify-between gap-2 border-t border-(--line) pt-4"
							>
								<div class="flex items-center gap-2">
									<button
										type="submit"
										data-testid="rt-submit"
										disabled={realtimeEditor.pending}
										class="wb-btn wb-btn-primary"
									>
										{realtimeEditor.pending ? 'Guardando...' : 'Guardar cambios'}
									</button>
									<button
										type="button"
										onclick={() => realtimeEditor.reset()}
										class="wb-btn wb-btn-secondary"
									>
										Descartar
									</button>
								</div>
								<span
									data-testid="rt-dirty-pill"
									class="font-mono text-xs {realtimeEditor.dirty
										? 'text-(--warn-ink)'
										: 'text-(--ink-muted)'}"
								>
									dirty: {realtimeEditor.dirty ? 'true' : 'false'}
								</span>
							</div>
						</form>
					{:else}
						<p class="text-xs text-(--ink-secondary)">Cargando productos desde Convex...</p>
					{/if}
				</div>
			</FlipCard>

			<FlipCard
				title="Productos en Convex ({productosQuery.data?.length ?? 0})"
				badge="haz clic para cargar"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_productos.ts)"
				codeTabs={archivosEditServerTabs}
				bind:flipped={rtServerFlipped}
				testIdPrefix="lf-rt-server"
				class="xl:col-span-7"
			>
				<div class="max-h-112.5 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Producto</th>
								<th class="w-28 px-3 py-2.5 text-right font-medium">Precio</th>
								<th class="w-24 px-4 py-2.5 text-right font-medium">Editor</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each productosQuery.data ?? [] as item (item._id)}
								{@const active = selectedProducto?._id === item._id}
								<tr
									class="transition-colors {active
										? 'bg-(--accent-soft)/50'
										: 'hover:bg-(--bg-subtle)'}"
								>
									<td class="px-4 py-2.5 font-medium text-(--ink-primary)">{item.nombre}</td>
									<td class="px-3 py-2.5 text-right font-mono tabular-nums">
										${item.precio.toFixed(2)}
									</td>
									<td class="px-4 py-2.5 text-right">
										<button
											type="button"
											onclick={() => selectRealtimeProduct(item)}
											class="wb-btn wb-btn-sm {active ? 'wb-btn-accent' : 'wb-btn-secondary'}"
										>
											{active ? 'Activo' : 'Seleccionar'}
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>
		</div>

		<!-- ESCENARIO 2: Edición en lista con .for(id) -->
	{:else if activeTab === 'for'}
		<section class="wb-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
			<div class="flex flex-wrap items-center gap-3">
				<span class="font-mono text-[11px] font-semibold text-(--ink-muted)">.for(id)</span>
				<span class="text-(--ink-secondary)">
					Instancias activas en lista:
					<strong class="font-mono text-(--ink-primary) tabular-nums">
						{(productosQuery.data ?? []).slice(0, 6).length}
					</strong>
				</span>
			</div>
			<span class="text-(--ink-muted)">
				Prueba escribir <code>x</code> en una fila y pulsar Guardar: su error queda aislado a esa fila.
			</span>
		</section>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Filas independientes .for(id)"
				badge="editarProductoFila.for()"
				frontLabel="Lista"
				backLabel="Cliente"
				codeTitle="Cliente · svexValid.for(id)"
				codeTabs={forListClientTabs}
				bind:flipped={forClientFlipped}
				testIdPrefix="lf-for-client"
				class="xl:col-span-6"
			>
				<div class="divide-y divide-(--line)">
					{#each (productosQuery.data ?? []).slice(0, 6) as item (item._id)}
						{@const row = editarProductoFila.for(item._id, {
							initial: { nombre: item.nombre, precio: item.precio },
							extra: () => ({ id: item._id, imagenesIds: item.imagenesIds })
						})}
						{@const del = eliminarProducto.for(item._id)}
						<form
							{...row.form}
							data-testid="for-prod-row"
							class="px-4 py-3 transition-colors hover:bg-(--bg-subtle)"
						>
							<div class="flex flex-wrap items-center gap-2">
								<input
									{...row.field('nombre')}
									type="text"
									aria-label="Nombre de {item.nombre}"
									data-testid="for-prod-nombre"
									class="wb-input h-8 min-w-35 flex-1 text-xs"
								/>
								<input
									{...row.field('precio')}
									type="number"
									step="0.01"
									aria-label="Precio de {item.nombre}"
									data-testid="for-prod-precio"
									class="wb-input h-8 w-24 shrink-0 text-xs tabular-nums"
								/>
								<button
									type="submit"
									data-testid="for-prod-save"
									disabled={row.pending}
									class="wb-btn wb-btn-secondary wb-btn-sm shrink-0"
								>
									{row.pending ? '...' : 'Guardar'}
								</button>
								<button
									type="button"
									aria-label="Eliminar {item.nombre}"
									disabled={del.pending}
									onclick={() => del.run({ id: item._id })}
									class="wb-btn wb-btn-ghost wb-btn-sm shrink-0 px-2 text-(--ink-muted) hover:text-(--err-ink)"
								>
									<Icon name="trash" size={13} />
								</button>
							</div>
							{#if row.errors.nombre || row.errors.precio}
								<p data-testid="for-prod-error" class="wb-error mt-1.5 text-[11px]">
									<Icon name="alert" size={12} />
									<span>{row.errors.nombre ?? row.errors.precio}</span>
								</p>
							{/if}
						</form>
					{/each}
				</div>
			</FlipCard>

			<FlipCard
				title="Productos en Convex ({productosQuery.data?.length ?? 0})"
				badge="estado persistido"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_productos.ts)"
				codeTabs={homeServerTabs}
				bind:flipped={forServerFlipped}
				testIdPrefix="lf-for-server"
				class="xl:col-span-6"
			>
				<div class="max-h-112.5 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Producto</th>
								<th class="w-28 px-3 py-2.5 text-right font-medium">Precio</th>
								<th class="w-24 px-4 py-2.5 text-right font-medium">Imágenes</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each productosQuery.data ?? [] as item (item._id)}
								<tr class="hover:bg-(--bg-subtle)">
									<td class="px-4 py-2.5 font-medium text-(--ink-primary)">{item.nombre}</td>
									<td class="px-3 py-2.5 text-right font-mono tabular-nums">
										${item.precio.toFixed(2)}
									</td>
									<td class="px-4 py-2.5 text-right text-xs text-(--ink-muted) tabular-nums">
										{item.imagenes.length}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>
		</div>

		<!-- ESCENARIO 3: Tareas CRUD con Zod v4 + svexMutation.for() -->
	{:else if activeTab === 'tareas'}
		<StateBar
			valid={nuevaTarea.valid}
			dirty={nuevaTarea.dirty}
			submitted={nuevaTarea.submitted}
			pending={nuevaTarea.pending}
			dirtyFields={nuevaTarea.dirtyFields}
			touchedFields={nuevaTarea.touchedFields}
			errors={nuevaTarea.errors.all}
			dataSnapshot={nuevaTarea.data}
			testIdPrefix="tareas-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Nueva tarea (Zod v4)"
				badge="api.test_tareas.crear"
				frontLabel="Form"
				backLabel="Cliente"
				codeTitle="Cliente · Zod v4 + svexMutation.for()"
				codeTabs={tareasClientTabs}
				bind:flipped={tareasClientFlipped}
				testIdPrefix="lf-tareas-client"
				class="xl:col-span-5"
			>
				<form {...nuevaTarea.form} class="space-y-4 p-5">
					<div>
						<label for="tarea-texto" class="wb-label">Descripción de la tarea</label>
						<input
							id="tarea-texto"
							{...nuevaTarea.field('texto')}
							type="text"
							placeholder="Ej. Verificar rollback de ConvexError..."
							data-testid="tarea-new-texto"
							class="wb-input"
						/>
						{#if nuevaTarea.errors.texto}
							<p class="wb-error">
								<Icon name="alert" size={14} />
								<span>{nuevaTarea.errors.texto}</span>
							</p>
						{:else}
							<p class="wb-hint">Entre 3 y 120 caracteres (esquema Zod v4)</p>
						{/if}
					</div>

					<div>
						<label for="tarea-prioridad" class="wb-label">Prioridad</label>
						<select
							id="tarea-prioridad"
							{...nuevaTarea.field('prioridad')}
							data-testid="tarea-new-prioridad"
							class="wb-input"
						>
							<option value="alta">Alta</option>
							<option value="media">Media</option>
							<option value="baja">Baja</option>
						</select>
					</div>

					<label class="inline-flex cursor-pointer items-center gap-2 text-xs text-(--ink-primary)">
						<input {...nuevaTarea.field('isCompleted')} type="checkbox" class="h-4 w-4 rounded" />
						<span>Marcar como completada al crear</span>
					</label>

					<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
						<button
							type="submit"
							data-testid="tarea-new-submit"
							disabled={nuevaTarea.pending}
							class="wb-btn wb-btn-primary"
						>
							{nuevaTarea.pending ? 'Guardando...' : 'Crear tarea'}
						</button>
						<button
							type="button"
							onclick={() =>
								nuevaTarea.reset({ texto: '', prioridad: 'media', isCompleted: false })}
							class="wb-btn wb-btn-secondary"
						>
							Resetear
						</button>
					</div>
				</form>
			</FlipCard>

			<FlipCard
				title="Tareas en Convex ({tareasQuery.data?.length ?? 0})"
				badge="test_tareas"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_tareas.ts)"
				codeTabs={tareasServerTabs}
				bind:flipped={tareasServerFlipped}
				testIdPrefix="lf-tareas-server"
				class="xl:col-span-7"
			>
				<div class="max-h-112.5 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="w-12 px-4 py-2.5 font-medium">Ok</th>
								<th class="px-2 py-2.5 font-medium">Tarea</th>
								<th class="w-24 px-3 py-2.5 font-medium">Prioridad</th>
								<th class="w-20 px-4 py-2.5 text-right font-medium">Acción</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each tareasQuery.data ?? [] as tarea (tarea._id)}
								{@const tog = toggleTarea.for(tarea._id)}
								{@const del = eliminarTarea.for(tarea._id)}
								<tr
									data-testid="tarea-row"
									data-tarea-texto={tarea.texto}
									class="transition-colors hover:bg-(--bg-subtle)"
								>
									<td class="px-4 py-2.5">
										<button
											type="button"
											data-testid="tarea-toggle"
											aria-pressed={tarea.isCompleted}
											aria-label={tarea.isCompleted ? 'Marcar pendiente' : 'Marcar completada'}
											disabled={tog.pending}
											onclick={() => tog.run({ id: tarea._id })}
											class="flex h-5 w-5 cursor-pointer items-center justify-center rounded border transition-colors {tarea.isCompleted
												? 'border-(--ok-ink) bg-(--ok-ink) text-white'
												: 'border-(--line-strong) bg-(--bg-surface) hover:border-(--accent)'}"
										>
											{#if tarea.isCompleted}
												<Icon name="check" size={12} />
											{/if}
										</button>
									</td>
									<td
										class="px-2 py-2.5 {tarea.isCompleted
											? 'text-(--ink-muted) line-through'
											: 'text-(--ink-primary)'}"
									>
										{tarea.texto}
									</td>
									<td class="px-3 py-2.5">
										<span
											class="rounded px-2 py-0.5 font-mono text-[11px] font-medium {tarea.prioridad ===
											'alta'
												? 'bg-(--err-bg) text-(--err-ink)'
												: tarea.prioridad === 'media'
													? 'bg-(--warn-bg) text-(--warn-ink)'
													: 'bg-(--bg-subtle) text-(--ink-secondary)'}"
										>
											{tarea.prioridad ?? 'media'}
										</span>
									</td>
									<td class="px-4 py-2.5 text-right">
										<button
											type="button"
											data-testid="tarea-delete"
											aria-label="Eliminar tarea"
											disabled={del.pending}
											onclick={() => del.run({ id: tarea._id })}
											class="wb-btn wb-btn-ghost wb-btn-sm px-2 text-(--ink-muted) hover:text-(--err-ink)"
										>
											<Icon name="trash" size={13} />
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>
		</div>

		<!-- ESCENARIO 4: Campos anidados + validador async AbortSignal (test_perfiles) -->
	{:else}
		<StateBar
			valid={perfilForm.valid}
			dirty={perfilForm.dirty}
			submitted={perfilForm.submitted}
			pending={perfilForm.pending}
			uploading={perfilForm.uploading}
			dirtyFields={perfilForm.dirtyFields}
			touchedFields={perfilForm.touchedFields}
			errors={perfilForm.errors.all}
			dataSnapshot={perfilForm.data}
			testIdPrefix="perfil-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Perfil anidado + slug async"
				badge="api.test_perfiles.crear"
				frontLabel="Form"
				backLabel="Cliente"
				codeTitle="Cliente · Dot-paths + AbortSignal"
				codeTabs={perfilClientTabs}
				bind:flipped={perfilClientFlipped}
				testIdPrefix="lf-perfil-client"
				class="xl:col-span-6"
			>
				<form {...perfilForm.form} class="space-y-4 p-5">
					<div class="grid gap-3.5 sm:grid-cols-2">
						<div>
							<label for="perfil-slug" class="wb-label">Slug (validador async)</label>
							<input
								id="perfil-slug"
								{...perfilForm.field('slug')}
								type="text"
								placeholder="Prueba 'ana-dev' o uno nuevo"
								data-testid="perfil-slug"
								class="wb-input font-mono"
							/>
							{#if perfilForm.errors.slug}
								<p data-testid="perfil-err-slug" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{perfilForm.errors.slug}</span>
								</p>
							{:else if slugStatus === 'checking'}
								<p class="wb-hint text-(--accent)">Consultando disponibilidad en Convex...</p>
							{:else if slugStatus === 'available'}
								<p
									data-testid="slug-available"
									class="mt-1 flex items-center gap-1 text-xs font-medium text-(--ok-ink)"
								>
									<Icon name="check" size={13} />
									<span>Slug disponible</span>
								</p>
							{/if}
						</div>

						<div>
							<label for="perfil-nombre" class="wb-label">Nombre completo</label>
							<input
								id="perfil-nombre"
								{...perfilForm.field('nombre')}
								type="text"
								placeholder="Laura Méndez"
								data-testid="perfil-nombre"
								class="wb-input"
							/>
							{#if perfilForm.errors.nombre}
								<p class="wb-error">{perfilForm.errors.nombre}</p>
							{/if}
						</div>

						<div>
							<label for="perfil-edad" class="wb-label">Edad</label>
							<input
								id="perfil-edad"
								{...perfilForm.field('edad')}
								type="number"
								data-testid="perfil-edad"
								class="wb-input tabular-nums"
							/>
							{#if perfilForm.errors.edad}
								<p class="wb-error">{perfilForm.errors.edad}</p>
							{/if}
						</div>

						<div>
							<label for="perfil-rol" class="wb-label">Rol</label>
							<select
								id="perfil-rol"
								{...perfilForm.field('rol')}
								data-testid="perfil-rol"
								class="wb-input"
							>
								<option value="admin">Admin</option>
								<option value="editor">Editor</option>
								<option value="viewer">Viewer</option>
							</select>
						</div>

						<div>
							<label for="perfil-calle" class="wb-label">
								Calle (<code>direccion.calle</code>)
							</label>
							<input
								id="perfil-calle"
								{...perfilForm.field('direccion.calle')}
								type="text"
								placeholder="Av. Central 404"
								data-testid="perfil-calle"
								class="wb-input"
							/>
							{#if perfilForm.errors['direccion.calle']}
								<p class="wb-error">{perfilForm.errors['direccion.calle']}</p>
							{/if}
						</div>

						<div>
							<label for="perfil-ciudad" class="wb-label">
								Ciudad (<code>direccion.ciudad</code>)
							</label>
							<input
								id="perfil-ciudad"
								{...perfilForm.field('direccion.ciudad')}
								type="text"
								placeholder="Bogotá"
								data-testid="perfil-ciudad"
								class="wb-input"
							/>
							{#if perfilForm.errors['direccion.ciudad']}
								<p class="wb-error">{perfilForm.errors['direccion.ciudad']}</p>
							{/if}
						</div>
					</div>

					<div>
						<span class="wb-label">Etiquetas (checkbox group)</span>
						<div class="flex flex-wrap gap-3 text-xs text-(--ink-primary)">
							{#each availableTags as tag (tag)}
								<label class="inline-flex cursor-pointer items-center gap-1.5">
									<input
										{...perfilForm.field('tags', tag)}
										type="checkbox"
										class="h-4 w-4 rounded"
									/>
									<span class="font-mono">{tag}</span>
								</label>
							{/each}
						</div>
						{#if perfilForm.errors.tags}
							<p class="wb-error">{perfilForm.errors.tags}</p>
						{/if}
					</div>

					<FileDropzone
						id="perfil-avatar"
						label="Avatar (archivo único opcional)"
						hint="PNG, JPG o WebP · máx. 2 MB"
						multiple={false}
						fieldProps={perfilForm.field('avatarId')}
						files={perfilForm.files('avatarId')}
						error={perfilForm.errors.avatarId}
						uploading={perfilForm.uploading}
						progress={perfilForm.progress()}
						inputTestId="perfil-avatar"
						errorTestId="perfil-err-avatar"
					/>

					<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
						<button
							type="submit"
							data-testid="perfil-submit"
							disabled={perfilForm.pending}
							class="wb-btn wb-btn-primary"
						>
							{perfilForm.pending ? 'Guardando perfil...' : 'Crear perfil'}
						</button>
						<button
							type="button"
							onclick={() => {
								perfilForm.reset();
								slugStatus = 'idle';
							}}
							class="wb-btn wb-btn-secondary"
						>
							Resetear
						</button>
					</div>
				</form>
			</FlipCard>

			<FlipCard
				title="Perfiles en Convex ({perfilesQuery.data?.length ?? 0})"
				badge="test_perfiles"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (test_perfiles.ts)"
				codeTabs={perfilServerTabs}
				bind:flipped={perfilServerFlipped}
				testIdPrefix="lf-perfil-server"
				class="xl:col-span-6"
			>
				<div data-testid="perfiles-list" class="max-h-135 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Perfil</th>
								<th class="px-3 py-2.5 font-medium">Ubicación</th>
								<th class="w-20 px-4 py-2.5 text-right font-medium">Acción</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each perfilesQuery.data ?? [] as item (item._id)}
								{@const del = eliminarPerfil.for(item._id)}
								<tr class="hover:bg-(--bg-subtle)">
									<td class="px-4 py-2.5">
										<div class="flex items-center gap-3">
											{#if item.avatarUrl}
												<img
													src={item.avatarUrl}
													alt={item.nombre}
													class="h-8 w-8 shrink-0 rounded-full border border-(--line) object-cover"
												/>
											{:else}
												<div
													class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-(--bg-subtle) font-mono text-xs font-medium text-(--ink-secondary)"
												>
													{item.nombre.slice(0, 1).toUpperCase()}
												</div>
											{/if}
											<div class="min-w-0">
												<div class="flex items-center gap-1.5">
													<span class="font-medium text-(--ink-primary)">{item.nombre}</span>
													<span class="font-mono text-[11px] text-(--accent)">
														@{item.slug}
													</span>
												</div>
												<div class="font-mono text-[11px] text-(--ink-muted)">
													{item.rol} · {item.tags.join(', ')}
												</div>
											</div>
										</div>
									</td>
									<td class="px-3 py-2.5 text-xs text-(--ink-secondary)">
										<div>{item.direccion.ciudad}</div>
										<div class="text-[11px] text-(--ink-muted)">{item.direccion.calle}</div>
									</td>
									<td class="px-4 py-2.5 text-right">
										<button
											type="button"
											data-testid="del-perfil-{item.slug}"
											disabled={del.pending}
											onclick={() => del.run({ id: item._id })}
											class="wb-btn wb-btn-danger wb-btn-sm"
										>
											<Icon name="trash" size={13} />
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>
		</div>
	{/if}
</div>
