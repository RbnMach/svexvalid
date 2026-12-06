<script lang="ts">
	import { useQuery } from 'convex-svelte';
	import { svexValid, svexMutation, type SvexValidateMode } from '#lib';
	import { api } from '../../convex/_generated/api.js';
	import { productoValibotSchema } from '../../convex/validators/index.js';
	import FileDropzone from '../_components/FileDropzone.svelte';
	import FlipCard from '../_components/FlipCard.svelte';
	import Icon from '../_components/Icon.svelte';
	import ModeSelector from '../_components/ModeSelector.svelte';
	import StateBar from '../_components/StateBar.svelte';
	import { homeClientTabs, homeServerTabs } from '../_components/codeExamples.js';
	import type { InspectorEvent } from '../_components/inspector.js';

	const productosQuery = useQuery(api.test_productos.listar, {});
	const eliminarProducto = svexMutation(api.test_productos.eliminar);

	let validateMode = $state<SvexValidateMode>('auto');
	let debounceMs = $state(300);
	let clientFlipped = $state(false);
	let serverFlipped = $state(false);
	let eventSeq = 0;
	let events = $state<InspectorEvent[]>([]);

	function pushEvent(kind: InspectorEvent['kind'], text: string) {
		const time = new Date().toLocaleTimeString('es-ES', {
			hour12: false,
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
		events = [{ id: ++eventSeq, time, kind, text }, ...events].slice(0, 6);
	}

	// upload y registerUpload se heredan automáticamente de configureSvexValid() en +layout.svelte
	const p = svexValid(productoValibotSchema, api.test_productos.crear, {
		validateOn: () => validateMode,
		debounce: () => debounceMs,
		uploadPurpose: 'producto-playground',
		maxTotalBytes: 10 * 1024 * 1024,
		onFileUploaded: (_storageId, file) => {
			pushEvent('info', `Subido "${file.name}" (${Math.max(1, Math.round(file.size / 1024))} KB)`);
		},
		onSuccess(res) {
			if (res && '__svex' in res && res.__svex === 'message') {
				pushEvent('success', res.text);
			}
		},
		onError(err) {
			pushEvent(err.type === 'validation' ? 'warn' : 'error', `${err.type}: ${err.message}`);
		}
	});

	function llenarEjemploDuplicado() {
		const first = productosQuery.data?.[0];
		if (!first) return;
		clientFlipped = false;
		p.load({ nombre: first.nombre, precio: first.precio });
		pushEvent('info', `Cargado "${first.nombre}" para probar res.fail("nombre")`);
	}

	function focusFieldFromSummary(path: string) {
		const idMap: Record<string, string> = {
			nombre: 'prod-nombre',
			precio: 'prod-precio',
			imagenesIds: 'prod-files'
		};
		const el = document.getElementById(idMap[path] ?? '');
		el?.focus();
	}
</script>

<div class="space-y-4">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div class="max-w-2xl">
			<h1 class="text-[20px] font-medium tracking-[-0.02em] text-(--ink-primary)">
				Formulario completo con &lt;form&gt;
			</h1>
			<p class="mt-0.5 text-[13px] text-(--ink-secondary)">
				Un solo esquema Valibot valida en cliente y en Convex con <code>svexValid</code> (guard y
				magic bytes activos por defecto), sube imágenes automáticamente y limpia huérfanos en
				<code>res.fail()</code>. Voltea cualquier tarjeta para ver su código.
			</p>
		</div>

		{#if (productosQuery.data?.length ?? 0) > 0}
			<button
				type="button"
				data-testid="btn-fill-duplicate"
				onclick={llenarEjemploDuplicado}
				class="wb-btn wb-btn-secondary wb-btn-sm"
			>
				<Icon name="copy" size={14} class="text-(--ink-muted)" />
				<span>Probar error de duplicado</span>
			</button>
		{/if}
	</div>

	<ModeSelector
		bind:mode={validateMode}
		bind:debounceMs
		prefix="home-mode"
		onModeChange={(next) => pushEvent('info', `Modo cambiado a "${next}"`)}
	/>

	<StateBar
		valid={p.valid}
		dirty={p.dirty}
		submitted={p.submitted}
		pending={p.pending}
		uploading={p.uploading}
		dirtyFields={p.dirtyFields}
		touchedFields={p.touchedFields}
		errors={p.errors.all}
		dataSnapshot={p.data}
		{events}
		testIdPrefix="home-inspector"
	/>

	<div class="grid items-start gap-5 xl:grid-cols-12">
		<FlipCard
			title="Registrar producto"
			badge="api.test_productos.crear"
			frontLabel="Form"
			backLabel="Cliente"
			codeTitle="Cliente · Svelte 5 + Valibot"
			codeTabs={homeClientTabs}
			bind:flipped={clientFlipped}
			testIdPrefix="home-client"
			class="xl:col-span-5"
		>
			<div class="p-5">
				{#if p.submitted && p.errors.all.length > 0}
					<div
						role="alert"
						data-testid="home-error-summary"
						class="mb-4 rounded-lg border border-(--err-border) bg-(--err-bg) px-3.5 py-2.5 text-xs text-(--err-ink)"
					>
						<div class="flex items-center gap-1.5 font-medium">
							<Icon name="alert" size={14} />
							<span>
								Hay {p.errors.all.length}
								{p.errors.all.length === 1 ? 'campo por corregir' : 'campos por corregir'}
							</span>
						</div>
						<ul class="mt-1.5 space-y-1 pl-5">
							{#each p.errors.all as issue (`${issue.path}:${issue.message}`)}
								<li class="list-disc">
									<button
										type="button"
										onclick={() => focusFieldFromSummary(issue.path)}
										class="cursor-pointer text-left underline decoration-current/40 underline-offset-2 hover:decoration-current"
									>
										<span class="font-mono">{issue.path || 'formulario'}</span>: {issue.message}
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				<form {...p.form} class="space-y-4">
					<div class="grid gap-3.5 sm:grid-cols-12">
						<div class="sm:col-span-8">
							<label for="prod-nombre" class="wb-label">Nombre</label>
							<input
								id="prod-nombre"
								{...p.field('nombre')}
								type="text"
								placeholder="Teclado mecánico 75%"
								aria-describedby={p.errors.nombre ? 'prod-nombre-err' : undefined}
								data-testid="input-nombre"
								class="wb-input"
							/>
							{#if p.errors.nombre}
								<p id="prod-nombre-err" data-testid="error-nombre" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{p.errors.nombre}</span>
								</p>
							{:else}
								<p class="wb-hint">Mín. 3 caracteres · único en Convex</p>
							{/if}
						</div>

						<div class="sm:col-span-4">
							<label for="prod-precio" class="wb-label">Precio (USD)</label>
							<input
								id="prod-precio"
								{...p.field('precio')}
								type="number"
								step="0.01"
								placeholder="49.90"
								aria-describedby={p.errors.precio ? 'prod-precio-err' : undefined}
								data-testid="input-precio"
								class="wb-input tabular-nums"
							/>
							{#if p.errors.precio}
								<p id="prod-precio-err" data-testid="error-precio" class="wb-error">
									<Icon name="alert" size={14} />
									<span>{p.errors.precio}</span>
								</p>
							{:else}
								<p class="wb-hint">Mayor a 0</p>
							{/if}
						</div>
					</div>

					<FileDropzone
						id="prod-files"
						label="Imágenes del producto"
						hint="Hasta 5 archivos JPG, PNG o WebP · máx. 5 MB c/u"
						fieldProps={p.field('imagenesIds')}
						files={p.files('imagenesIds')}
						error={p.errors.imagenesIds}
						formError={p.errors.$form}
						uploading={p.uploading}
						progress={p.progress()}
						maxTotalBytes={10 * 1024 * 1024}
						onAbort={p.abortUpload}
						inputTestId="input-imagenes"
						errorTestId="error-imagenes"
						itemTestId="home-file-item"
						removeTestId="home-file-remove"
					/>

					<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
						<button
							type="submit"
							data-testid="btn-submit"
							disabled={p.pending}
							class="wb-btn wb-btn-primary"
						>
							{#if p.uploading}
								Subiendo {p.progress().percent}%
							{:else if p.pending}
								Guardando...
							{:else}
								Guardar producto
							{/if}
						</button>
						<button
							type="button"
							data-testid="btn-reset"
							onclick={() => {
								p.reset();
								pushEvent('info', 'Estado del formulario restablecido');
							}}
							class="wb-btn wb-btn-secondary"
						>
							Resetear
						</button>
					</div>
				</form>
			</div>
		</FlipCard>

		<FlipCard
			title="Productos en Convex ({productosQuery.data?.length ?? 0})"
			badge="useQuery"
			frontLabel="Tabla"
			backLabel="Convex"
			codeTitle="Servidor · Convex (test_productos.ts)"
			codeTabs={homeServerTabs}
			bind:flipped={serverFlipped}
			testIdPrefix="home-server"
			class="xl:col-span-7"
		>
			{#if productosQuery.isLoading}
				<div class="flex flex-1 items-center justify-center px-6 py-12 text-xs text-(--ink-muted)">
					Sincronizando productos desde Convex...
				</div>
			{:else if (productosQuery.data?.length ?? 0) === 0}
				<div class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
					<p class="text-sm font-medium text-(--ink-primary)">No hay productos registrados</p>
					<p class="mt-1 text-xs text-(--ink-secondary)">
						Crea uno a la izquierda o pulsa «Cargar datos demo» en la barra lateral.
					</p>
				</div>
			{:else}
				<div data-testid="productos-list" class="max-h-115 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Producto</th>
								<th class="w-24 px-3 py-2.5 text-right font-medium">Precio</th>
								<th class="hidden w-28 px-3 py-2.5 font-medium sm:table-cell">Storage</th>
								<th class="w-24 px-4 py-2.5 text-right font-medium">Acción</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each productosQuery.data ?? [] as item (item._id)}
								{@const del = eliminarProducto.for(item._id)}
								<tr data-testid="producto-row" class="transition-colors hover:bg-(--bg-subtle)">
									<td class="px-4 py-2.5">
										<div class="flex items-center gap-3">
											{#if item.imagenes[0]?.url}
												<img
													src={item.imagenes[0].url}
													alt={item.nombre}
													class="h-8 w-8 shrink-0 rounded-md border border-(--line) object-cover"
												/>
											{:else}
												<div
													class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-(--line) bg-(--bg-subtle) text-(--ink-muted)"
												>
													<Icon name="image" size={14} />
												</div>
											{/if}
											<span class="font-medium text-(--ink-primary)">{item.nombre}</span>
										</div>
									</td>
									<td class="px-3 py-2.5 text-right font-mono text-(--ink-primary) tabular-nums">
										${item.precio.toFixed(2)}
									</td>
									<td
										class="hidden px-3 py-2.5 text-xs text-(--ink-secondary) tabular-nums sm:table-cell"
									>
										{item.imagenes.length}
										{item.imagenes.length === 1 ? 'imagen' : 'imágenes'}
									</td>
									<td class="px-4 py-2.5 text-right">
										<button
											type="button"
											data-testid="del-prod-{item.nombre}"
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
</div>
