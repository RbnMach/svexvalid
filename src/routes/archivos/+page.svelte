<script lang="ts">
	import { useConvexClient, useQuery } from 'convex-svelte';
	import {
		computeFileSha256,
		svexValid,
		svexMutation,
		svexUpload,
		type SvexExistingFile,
		type SvexUploadAdapter
	} from '#lib';
	import { api } from '../../convex/_generated/api.js';
	import { productoValibotSchema } from '../../convex/validators/index.js';
	import FileDropzone from '../_components/FileDropzone.svelte';
	import FlipCard from '../_components/FlipCard.svelte';
	import Icon from '../_components/Icon.svelte';
	import StateBar from '../_components/StateBar.svelte';
	import {
		archivosBudgetClientTabs,
		archivosBudgetServerTabs,
		archivosEditClientTabs,
		archivosEditServerTabs,
		archivosSecurityClientTabs,
		archivosSecurityServerTabs
	} from '../_components/codeExamples.js';
	import type { InspectorEvent } from '../_components/inspector.js';

	const { data }: { data: { convexSiteUrl: string } } = $props();

	const convexClient = useConvexClient();
	const productosQuery = useQuery(api.test_productos.listar, {});
	const uploadsQuery = useQuery(api.svex_upload_guard.listarRecientes, {});
	const purgarHuerfanos = svexMutation(api.svex_upload_guard.purgarHuerfanosPrueba);

	const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

	type ScenarioTab = 'create' | 'edit' | 'security';
	let activeTab = $state<ScenarioTab>('create');

	let createClientFlipped = $state(false);
	let createServerFlipped = $state(false);
	let editClientFlipped = $state(false);
	let editServerFlipped = $state(false);
	let secClientFlipped = $state(false);
	let secServerFlipped = $state(false);

	let simulateSlowUpload = $state(false);
	let lastCancelNote = $state<string | null>(null);

	let evSeq = 0;
	let events = $state<InspectorEvent[]>([]);

	function pushEvent(kind: InspectorEvent['kind'], text: string) {
		const time = new Date().toLocaleTimeString('es-ES', {
			hour12: false,
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
		events = [{ id: ++evSeq, time, kind, text }, ...events].slice(0, 6);
	}

	const rawUploader = svexUpload(api.svex_upload_guard.generarUrlSubida, { registerUpload: false });
	const registeredUploader = svexUpload(api.svex_upload_guard.generarUrlSubida, {
		registerUpload: api.svex_upload_guard.registrarSubida,
		sendUploadFilename: true,
		uploadPurpose: 'security-lab'
	});

	// Adaptador que sube a Convex real o simula progreso lento cancelable para probar abortUpload()
	const uploadAdapter: SvexUploadAdapter = async (file, ctx) => {
		if (!simulateSlowUpload) {
			const uploadUrl = await convexClient.mutation(api.svex_upload_guard.generarUrlSubida, {});
			return await new Promise<string>((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				const onAbort = () => xhr.abort();
				if (ctx.signal.aborted) {
					const err = new Error('Subida cancelada');
					err.name = 'AbortError';
					reject(err);
					return;
				}
				ctx.signal.addEventListener('abort', onAbort, { once: true });
				xhr.upload.onprogress = (ev) => {
					const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size;
					const loaded = Math.min(total, ev.loaded);
					ctx.onProgress({
						percent: total > 0 ? Math.round((loaded / total) * 100) : 100,
						loaded,
						total,
						remaining: Math.max(0, total - loaded)
					});
				};
				xhr.onload = () => {
					ctx.signal.removeEventListener('abort', onAbort);
					if (xhr.status >= 200 && xhr.status < 300) {
						try {
							const parsed = JSON.parse(xhr.responseText) as { storageId?: string };
							if (parsed.storageId) {
								ctx.onProgress({ percent: 100, loaded: file.size, total: file.size, remaining: 0 });
								resolve(parsed.storageId);
								return;
							}
						} catch {
							// handled below
						}
					}
					reject(new Error(`Error subiendo archivo (HTTP ${xhr.status})`));
				};
				xhr.onerror = () => {
					ctx.signal.removeEventListener('abort', onAbort);
					reject(new Error('Error de red al subir archivo'));
				};
				xhr.onabort = () => {
					ctx.signal.removeEventListener('abort', onAbort);
					const err = new Error('Subida cancelada');
					err.name = 'AbortError';
					reject(err);
				};
				xhr.open('POST', uploadUrl);
				if (file.type) xhr.setRequestHeader('Content-Type', file.type);
				xhr.send(file);
			});
		}

		const total = Math.max(1024, file.size);
		for (const step of [20, 45, 70, 90]) {
			if (ctx.signal.aborted) {
				const err = new Error('Subida cancelada por el usuario');
				err.name = 'AbortError';
				throw err;
			}
			const loaded = Math.round((total * step) / 100);
			ctx.onProgress({ percent: step, loaded, total, remaining: total - loaded });
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(resolve, 450);
				ctx.signal.addEventListener(
					'abort',
					() => {
						clearTimeout(timer);
						const err = new Error('Subida cancelada por el usuario');
						err.name = 'AbortError';
						reject(err);
					},
					{ once: true }
				);
			});
		}
		return await rawUploader.send(file);
	};

	// --- ESCENARIO 1: CREAR CON PRESUPUESTO Y CANCELACIÓN ---
	const createForm = svexValid(productoValibotSchema, api.test_productos.crear, {
		upload: uploadAdapter,
		uploadPurpose: 'archivos-ui',
		maxTotalBytes: MAX_TOTAL_BYTES,
		maxTotalBytesMessage: 'El peso combinado de las imágenes supera el presupuesto de 2 MB',
		onFileUploaded: (_storageId, file) => {
			pushEvent('info', `Subido "${file.name}" y registrado en svex_upload_guard`);
		},
		onSuccess(res) {
			lastCancelNote = null;
			if (res && '__svex' in res && res.__svex === 'message') {
				pushEvent('success', `Convex guardó el producto: ${res.text}`);
			}
		},
		onError(err) {
			if (err.type === 'server' && /cancelad/i.test(err.message)) {
				lastCancelNote = 'Subida cancelada limpiamente sin insertar en Convex';
				pushEvent('warn', 'abortUpload() canceló la transferencia en curso');
			} else {
				pushEvent('warn', `Rechazado (${err.type}): ${err.message}`);
			}
		}
	});

	// --- ESCENARIO 2: EDITAR ARCHIVOS EXISTENTES (keepExisting + svexCleanupFiles) ---
	let editProductId = $state<string | null>(null);
	let lastCleanupCheck = $state<string | null>(null);

	const selectedForEdit = $derived.by(() => {
		const list = productosQuery.data ?? [];
		if (list.length === 0) return null;
		if (editProductId) {
			const found = list.find((p) => p._id === editProductId);
			if (found) return found;
		}
		return list.find((p) => p.imagenes.length > 0) ?? list[0];
	});

	function toExistingFiles(prod: NonNullable<typeof selectedForEdit>): SvexExistingFile[] {
		return prod.imagenes.map((img, idx) => ({
			storageId: img.storageId,
			url: img.url,
			name: `imagen-${idx + 1}`,
			size: img.size,
			type: img.contentType ?? 'image/png'
		}));
	}

	let prevIdsBeforeEdit: string[] = [];
	let submittedIdsInEdit: string[] = [];

	const editForm = svexValid(productoValibotSchema, api.test_productos.editar, {
		uploadPurpose: 'archivos-edit',
		maxTotalBytes: MAX_TOTAL_BYTES,
		initial: () =>
			selectedForEdit
				? {
						nombre: selectedForEdit.nombre,
						precio: selectedForEdit.precio,
						imagenesIds: toExistingFiles(selectedForEdit)
					}
				: undefined,
		extra: () => (selectedForEdit ? { id: selectedForEdit._id } : undefined),
		beforeSubmit(values) {
			prevIdsBeforeEdit = selectedForEdit?.imagenes.map((i) => i.storageId) ?? [];
			const rawIds = (values as { imagenesIds?: unknown }).imagenesIds;
			submittedIdsInEdit = Array.isArray(rawIds)
				? rawIds.filter((id): id is string => typeof id === 'string')
				: [];
			return values;
		},
		onFileUploaded: (_storageId, file) => {
			pushEvent('info', `Nueva imagen "${file.name}" subida durante edición`);
		},
		onSuccess(_res, ctx) {
			ctx.keep();
			pushEvent('success', 'Edición guardada con keepExisting + svexCleanupFiles');
			const currentIds = new Set(submittedIdsInEdit);
			const removedIds = prevIdsBeforeEdit.filter((id) => !currentIds.has(id));
			if (removedIds.length > 0) {
				void Promise.all(
					removedIds.map((id) =>
						convexClient.query(api.svex_upload_guard.existeEnStorage, { storageId: id as never })
					)
				).then((checks) => {
					const allGone = checks.every((c) => c === false);
					lastCleanupCheck = allGone
						? `svexCleanupFiles eliminó ${removedIds.length} archivo(s) de _storage (existeEnStorage = false)`
						: `Aviso: alguno seguía en _storage (${JSON.stringify(checks)})`;
				});
			} else {
				lastCleanupCheck = 'Imágenes existentes preservadas sin re-subirse (keepExisting)';
			}
		},
		onError(err) {
			pushEvent('warn', `Error en edición: ${err.message}`);
		}
	});

	function selectProductForEdit(id: string) {
		editProductId = id;
		lastCleanupCheck = null;
		editClientFlipped = false;
		const match = productosQuery.data?.find((p) => p._id === id);
		if (match) {
			editForm.load({
				nombre: match.nombre,
				precio: match.precio,
				imagenesIds: toExistingFiles(match)
			});
		}
	}

	const formatBytes = (bytes: number) =>
		bytes >= 1024 * 1024
			? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
			: `${(bytes / 1024).toFixed(1)} KB`;

	// --- ESCENARIO 3: AUDITORÍA DE SEGURIDAD (6 ATAQUES REALES) ---
	const VALID_PNG_BYTES = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
		0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
		0x42, 0x60, 0x82
	]);

	type AttackKey =
		'mime-spoof' | 'empty-file' | 'zod-max2' | 'sha256-tamper' | 'idor-owner' | 'http-headers';

	type AttackResult = {
		status: 'idle' | 'running' | 'pass' | 'fail';
		detail: string;
	};

	let labResults = $state<Record<AttackKey, AttackResult>>({
		'mime-spoof': { status: 'idle', detail: 'Sin ejecutar' },
		'empty-file': { status: 'idle', detail: 'Sin ejecutar' },
		'zod-max2': { status: 'idle', detail: 'Sin ejecutar' },
		'sha256-tamper': { status: 'idle', detail: 'Sin ejecutar' },
		'idor-owner': { status: 'idle', detail: 'Sin ejecutar' },
		'http-headers': { status: 'idle', detail: 'Sin ejecutar' }
	});

	let runningAll = $state(false);

	const attacksMeta: ReadonlyArray<{ key: AttackKey; title: string; summary: string }> = [
		{
			key: 'mime-spoof',
			title: 'MIME spoofing (SVG disfrazado de PNG)',
			summary: 'Inspecciona magic bytes reales, rechaza SVG XSS y lo borra de _storage'
		},
		{
			key: 'empty-file',
			title: 'Archivo vacío de 0 bytes',
			summary: 'Rechaza image/png vacío y elimina el archivo huérfano de _storage'
		},
		{
			key: 'zod-max2',
			title: 'Zod v4 .max(2) con 3 PNGs',
			summary: 'Supera short-circuit de Zod v4 y borra los 3 archivos subidos (0 fugas)'
		},
		{
			key: 'sha256-tamper',
			title: 'Integridad SHA-256 manipulada',
			summary: 'Compara Hex ↔ Base64 en tiempo constante, rechaza y borra de _storage'
		},
		{
			key: 'idor-owner',
			title: 'Robo IDOR entre usuarios',
			summary: 'Impide que Usuario B adjunte o borre un storageId de Usuario A'
		},
		{
			key: 'http-headers',
			title: 'Cabeceras HTTP seguras (/svex-file)',
			summary: 'Verifica nosniff, CSP sandbox y Content-Disposition: attachment'
		}
	];

	const passedAttacksCount = $derived(
		attacksMeta.filter((a) => labResults[a.key].status === 'pass').length
	);

	function makeValidPng(name: string): File {
		return new File([VALID_PNG_BYTES], name, { type: 'image/png' });
	}

	async function runAttack(key: AttackKey) {
		labResults[key] = { status: 'running', detail: 'Ejecutando contra Convex...' };
		try {
			const stamp = Date.now();
			if (key === 'mime-spoof') {
				const svgPayload =
					'<svg xmlns="http://www.w3.org/2000/svg"><scr' + 'ipt>alert(1)</scr' + 'ipt></svg>';
				const fakePng = new File([svgPayload], 'malicioso.png', { type: 'image/png' });
				const storageId = await registeredUploader.send(fakePng);
				const res = await convexClient.mutation(api.test_productos.crear, {
					nombre: `Lab Spoof ${stamp}`,
					precio: 12,
					imagenesIds: [storageId as never]
				});
				const exists = await convexClient.query(api.svex_upload_guard.existeEnStorage, {
					storageId: storageId as never
				});
				const rejected = res.__svex === 'validation';
				labResults[key] =
					rejected && !exists
						? {
								status: 'pass',
								detail: `Rechazado ("${res.issues[0]?.message}") · existeEnStorage = false`
							}
						: {
								status: 'fail',
								detail: `Inesperado: rejected=${String(rejected)}, exists=${String(exists)}`
							};
				return;
			}

			if (key === 'empty-file') {
				const empty = new File([], 'vacio.png', { type: 'image/png' });
				const storageId = await registeredUploader.send(empty);
				const res = await convexClient.mutation(api.test_productos.crear, {
					nombre: `Lab Empty ${stamp}`,
					precio: 15,
					imagenesIds: [storageId as never]
				});
				const exists = await convexClient.query(api.svex_upload_guard.existeEnStorage, {
					storageId: storageId as never
				});
				const rejected = res.__svex === 'validation';
				labResults[key] =
					rejected && !exists
						? {
								status: 'pass',
								detail: `Rechazado ("${res.issues[0]?.message}") · existeEnStorage = false`
							}
						: {
								status: 'fail',
								detail: `Inesperado: rejected=${String(rejected)}, exists=${String(exists)}`
							};
				return;
			}

			if (key === 'zod-max2') {
				const ids = await registeredUploader.sendMany([
					makeValidPng('z1.png'),
					makeValidPng('z2.png'),
					makeValidPng('z3.png')
				]);
				const res = await convexClient.mutation(api.test_productos.crearZod, {
					nombre: `Lab Zod3 ${stamp}`,
					precio: 25,
					imagenesIds: ids as never[]
				});
				const checks = await Promise.all(
					ids.map((id) =>
						convexClient.query(api.svex_upload_guard.existeEnStorage, { storageId: id as never })
					)
				);
				const rejected = res.__svex === 'validation';
				const allDeleted = checks.every((c) => c === false);
				labResults[key] =
					rejected && allDeleted
						? {
								status: 'pass',
								detail: `Rechazado ("${res.issues[0]?.message}") · 3/3 borrados de _storage`
							}
						: {
								status: 'fail',
								detail: `Inesperado: rejected=${String(rejected)}, checks=${JSON.stringify(checks)}`
							};
				return;
			}

			if (key === 'sha256-tamper') {
				const png = makeValidPng('hash.png');
				const realHex = await computeFileSha256(png);
				const tamperedHex = (realHex.startsWith('0') ? '1' : '0') + realHex.slice(1);
				const storageId = await registeredUploader.send(png);
				const res = await convexClient.mutation(api.test_productos.crear, {
					nombre: `Lab Sha ${stamp}`,
					precio: 30,
					imagenesIds: [storageId as never],
					expectedSha256: { [storageId]: tamperedHex }
				});
				const exists = await convexClient.query(api.svex_upload_guard.existeEnStorage, {
					storageId: storageId as never
				});
				const rejected = res.__svex === 'validation';
				labResults[key] =
					rejected && !exists
						? {
								status: 'pass',
								detail: `Rechazado ("${res.issues[0]?.message}") · existeEnStorage = false`
							}
						: {
								status: 'fail',
								detail: `Inesperado: rejected=${String(rejected)}, exists=${String(exists)}`
							};
				return;
			}

			if (key === 'idor-owner') {
				const png = makeValidPng('victima.png');
				const storageId = await rawUploader.send(png);
				await convexClient.mutation(api.svex_upload_guard.registrarSubida, {
					storageId: storageId as never,
					ownerId: 'demo-victima-a',
					purpose: 'idor-test',
					filename: 'victima.png'
				});
				const res = await convexClient.mutation(api.test_productos.crear, {
					nombre: `Lab IDOR ${stamp}`,
					precio: 40,
					imagenesIds: [storageId as never],
					ownerId: 'demo-atacante-b'
				});
				const stillExists = await convexClient.query(api.svex_upload_guard.existeEnStorage, {
					storageId: storageId as never
				});
				await convexClient.mutation(api.svex_upload_guard.purgarHuerfanosPrueba, {
					olderThanMs: 0,
					batchSize: 50
				});
				const rejected = res.__svex === 'validation';
				labResults[key] =
					rejected && stillExists
						? {
								status: 'pass',
								detail: `Rechazado ("${res.issues[0]?.message}") · archivo de Víctima A intacto`
							}
						: {
								status: 'fail',
								detail: `Inesperado: rejected=${String(rejected)}, stillExists=${String(stillExists)}`
							};
				return;
			}

			if (key === 'http-headers') {
				if (!data.convexSiteUrl) {
					labResults[key] = {
						status: 'fail',
						detail: 'Falta PUBLIC_CONVEX_SITE_URL en .env.local'
					};
					return;
				}
				const png = makeValidPng('headers.png');
				const storageId = await rawUploader.send(png);
				await convexClient.mutation(api.svex_upload_guard.registrarSubida, {
					storageId: storageId as never,
					purpose: 'headers-test',
					filename: 'headers.png'
				});
				const url = `${data.convexSiteUrl}/svex-file?storageId=${encodeURIComponent(storageId)}&name=demo.png`;
				const resp = await fetch(url);
				const nosniff = resp.headers.get('x-content-type-options');
				const csp = resp.headers.get('content-security-policy');
				const disp = resp.headers.get('content-disposition');
				await convexClient.mutation(api.svex_upload_guard.purgarHuerfanosPrueba, {
					olderThanMs: 0,
					batchSize: 50
				});
				const ok =
					resp.ok &&
					nosniff === 'nosniff' &&
					Boolean(csp?.includes('sandbox')) &&
					Boolean(disp?.includes('attachment'));
				labResults[key] = ok
					? {
							status: 'pass',
							detail: `HTTP ${resp.status} · nosniff · CSP sandbox · attachment`
						}
					: {
							status: 'fail',
							detail: `HTTP ${resp.status} · nosniff=${String(nosniff)} · CSP=${String(csp)}`
						};
			}
		} catch (err) {
			labResults[key] = {
				status: 'fail',
				detail: err instanceof Error ? err.message : 'Error ejecutando verificación'
			};
		}
	}

	async function runAllAttacks() {
		runningAll = true;
		try {
			for (const item of attacksMeta) {
				await runAttack(item.key);
			}
		} finally {
			runningAll = false;
		}
	}

	const scenarioMeta: ReadonlyArray<{ id: ScenarioTab; title: string; summary: string }> = [
		{
			id: 'create',
			title: '1. Presupuesto y cancelación',
			summary:
				'Aplica presupuesto combinado de 2 MB (maxTotalBytes), barra de progreso en vivo, cancelación en vuelo (abortUpload) y metadatos verificados en la tabla svex_upload_guard.'
		},
		{
			id: 'edit',
			title: '2. Editar archivos (keepExisting)',
			summary:
				'Carga imágenes ya guardadas (SvexExistingFile), añade nuevas sin perder las anteriores y borra automáticamente de _storage las que quites mediante svexCleanupFiles.'
		},
		{
			id: 'security',
			title: '3. Auditoría de seguridad (6 checks)',
			summary:
				'Sube payloads maliciosos reales contra Convex (MIME spoofing SVG, 0 bytes, Zod .max(2), SHA-256 alterado, robo IDOR y cabeceras HTTP) y verifica 0 fugas en _storage.'
		}
	];

	const currentScenario = $derived(scenarioMeta.find((s) => s.id === activeTab) ?? scenarioMeta[0]);
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-[20px] font-medium tracking-[-0.02em] text-(--ink-primary)">
			Archivos, ciclo de vida y seguridad en Storage
		</h1>
		<p class="mt-0.5 text-[13px] text-(--ink-secondary)">
			Explora cada capacidad de archivos por separado: presupuesto + cancelación, edición
			<code>keepExisting</code> y auditoría adversarial contra Convex real.
		</p>
	</div>

	<!-- Selector limpio de 3 escenarios -->
	<div class="wb-panel overflow-hidden">
		<div
			role="tablist"
			aria-label="Escenarios de archivos y seguridad"
			class="flex flex-wrap gap-1 border-b border-(--line) bg-(--bg-subtle) p-1.5"
		>
			{#each scenarioMeta as tab (tab.id)}
				{@const active = activeTab === tab.id}
				<button
					type="button"
					role="tab"
					aria-selected={active}
					data-testid="tab-arch-{tab.id}"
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

	<!-- ESCENARIO 1: Presupuesto 2 MB + abortUpload() ↔ svexUploads -->
	{#if activeTab === 'create'}
		<StateBar
			valid={createForm.valid}
			dirty={createForm.dirty}
			submitted={createForm.submitted}
			pending={createForm.pending}
			uploading={createForm.uploading}
			dirtyFields={createForm.dirtyFields}
			touchedFields={createForm.touchedFields}
			errors={createForm.errors.all}
			dataSnapshot={createForm.data}
			{events}
			testIdPrefix="arch-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Subir producto (2 MB)"
				badge="maxTotalBytes"
				frontLabel="Form"
				backLabel="Cliente"
				codeTitle="Cliente · maxTotalBytes + abortUpload()"
				codeTabs={archivosBudgetClientTabs}
				bind:flipped={createClientFlipped}
				testIdPrefix="arch-budget-client"
				class="xl:col-span-5"
			>
				<div class="space-y-4 p-5">
					<div
						class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--line) bg-(--bg-subtle) px-3.5 py-2.5 text-xs"
					>
						<label class="inline-flex cursor-pointer items-center gap-2 text-(--ink-primary)">
							<input
								type="checkbox"
								bind:checked={simulateSlowUpload}
								data-testid="toggle-slow-upload"
								class="h-4 w-4 rounded"
							/>
							<span>Simular red lenta para probar <code>abortUpload()</code></span>
						</label>
					</div>

					<form {...createForm.form} class="space-y-4">
						<div class="grid gap-3.5 sm:grid-cols-12">
							<div class="sm:col-span-8">
								<label for="arch-nombre" class="wb-label">Nombre</label>
								<input
									id="arch-nombre"
									{...createForm.field('nombre')}
									type="text"
									placeholder="Cámara Mirrorless 4K"
									data-testid="arch-nombre"
									class="wb-input"
								/>
								{#if createForm.errors.nombre}
									<p data-testid="arch-error-nombre" class="wb-error">
										<Icon name="alert" size={14} />
										<span>{createForm.errors.nombre}</span>
									</p>
								{/if}
							</div>
							<div class="sm:col-span-4">
								<label for="arch-precio" class="wb-label">Precio (USD)</label>
								<input
									id="arch-precio"
									{...createForm.field('precio')}
									type="number"
									step="0.01"
									placeholder="59.00"
									data-testid="arch-precio"
									class="wb-input tabular-nums"
								/>
								{#if createForm.errors.precio}
									<p data-testid="arch-error-precio" class="wb-error">
										<Icon name="alert" size={14} />
										<span>{createForm.errors.precio}</span>
									</p>
								{/if}
							</div>
						</div>

						<FileDropzone
							id="arch-files"
							label="Imágenes del producto"
							hint="JPG, PNG o WebP · presupuesto combinado máx. 2 MB"
							fieldProps={createForm.field('imagenesIds')}
							files={createForm.files('imagenesIds')}
							error={createForm.errors.imagenesIds}
							formError={createForm.errors.$form}
							uploading={createForm.uploading}
							progress={createForm.progress()}
							maxTotalBytes={MAX_TOTAL_BYTES}
							onAbort={createForm.abortUpload}
							inputTestId="arch-files"
							errorTestId="arch-error-files"
							itemTestId="arch-file-item"
							removeTestId="arch-remove-file"
						/>

						{#if lastCancelNote}
							<p
								data-testid="arch-cancel-note"
								class="rounded-lg border border-(--warn-border) bg-(--warn-bg) px-3 py-2 text-xs text-(--warn-ink)"
							>
								{lastCancelNote}
							</p>
						{/if}

						<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
							<button
								type="submit"
								data-testid="arch-submit"
								disabled={createForm.pending}
								class="wb-btn wb-btn-primary"
							>
								{#if createForm.uploading}
									Subiendo {createForm.progress().percent}%
								{:else if createForm.pending}
									Guardando...
								{:else}
									Subir y guardar
								{/if}
							</button>
							<button
								type="button"
								onclick={() => {
									createForm.reset();
									lastCancelNote = null;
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
				title="svex_upload_guard ({uploadsQuery.data?.length ?? 0})"
				badge="pending → claimed"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · Convex (svex_upload_guard.ts + crons.ts)"
				codeTabs={archivosBudgetServerTabs}
				bind:flipped={createServerFlipped}
				testIdPrefix="arch-budget-server"
				class="xl:col-span-7"
			>
				{#snippet headerExtra()}
					<button
						type="button"
						data-testid="btn-purge-orphans"
						disabled={purgarHuerfanos.pending}
						onclick={() => purgarHuerfanos.run({ olderThanMs: 0, batchSize: 50 })}
						class="wb-btn wb-btn-secondary wb-btn-sm"
					>
						<Icon name="trash" size={12} class="text-(--ink-muted)" />
						<span>{purgarHuerfanos.pending ? 'Purgando...' : 'Purgar pending'}</span>
					</button>
				{/snippet}

				{#if (uploadsQuery.data?.length ?? 0) === 0}
					<div class="flex flex-1 items-center justify-center px-6 py-12 text-center">
						<p class="max-w-sm text-xs leading-relaxed text-(--ink-secondary)">
							No hay subidas activas en <code>svex_upload_guard</code>. Sube una imagen a la
							izquierda para verla pasar de <code>pending</code> a <code>claimed</code> con MIME y tamaño
							verificados en servidor.
						</p>
					</div>
				{:else}
					<div class="max-h-115 flex-1 overflow-y-auto">
						<table class="w-full border-collapse text-left text-xs">
							<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
								<tr class="border-b border-(--line) text-(--ink-muted)">
									<th class="px-4 py-2.5 font-medium">Archivo / ID</th>
									<th class="px-3 py-2.5 font-medium">MIME real</th>
									<th class="px-3 py-2.5 font-medium">Estado</th>
									<th class="px-3 py-2.5 font-medium">_storage</th>
									<th class="px-4 py-2.5 text-right font-medium">Tamaño</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-(--line)">
								{#each uploadsQuery.data ?? [] as row (row._id)}
									<tr class="hover:bg-(--bg-subtle)">
										<td class="px-4 py-2.5">
											<div class="font-mono text-[11px] text-(--ink-primary)">
												{row.filename ?? `${row.storageId.slice(0, 14)}…`}
											</div>
											{#if row.purpose}
												<div class="text-[10px] text-(--ink-muted)">{row.purpose}</div>
											{/if}
										</td>
										<td class="px-3 py-2.5 font-mono text-[11px] text-(--ink-secondary)">
											{row.detectedMime ?? row.declaredMime ?? row.contentType ?? '—'}
										</td>
										<td class="px-3 py-2.5">
											<span
												class="font-mono text-[11px] font-medium {row.status === 'claimed'
													? 'text-(--ok-ink)'
													: 'text-(--warn-ink)'}"
											>
												{row.status}
											</span>
										</td>
										<td class="px-3 py-2.5 font-mono text-[11px] text-(--ink-secondary)">
											{row.existsInStorage ? 'sí' : 'borrado'}
										</td>
										<td
											class="px-4 py-2.5 text-right font-mono text-[11px] text-(--ink-muted) tabular-nums"
										>
											{row.size !== undefined ? formatBytes(row.size) : '—'}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</FlipCard>
		</div>

		<!-- ESCENARIO 2: Editar archivos existentes (keepExisting + svexCleanupFiles) -->
	{:else if activeTab === 'edit'}
		<StateBar
			valid={editForm.valid}
			dirty={editForm.dirty}
			submitted={editForm.submitted}
			pending={editForm.pending}
			uploading={editForm.uploading}
			dirtyFields={editForm.dirtyFields}
			touchedFields={editForm.touchedFields}
			errors={editForm.errors.all}
			dataSnapshot={editForm.data}
			{events}
			testIdPrefix="arch-edit-inspector"
		/>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Editar imágenes (keepExisting)"
				badge="api.test_productos.editar"
				frontLabel="Editor"
				backLabel="Cliente"
				codeTitle="Cliente · SvexExistingFile"
				codeTabs={archivosEditClientTabs}
				bind:flipped={editClientFlipped}
				testIdPrefix="arch-edit-client"
				class="xl:col-span-5"
			>
				<div class="space-y-4 p-5">
					{#if selectedForEdit}
						<div>
							<label for="edit-prod-select" class="wb-label">Producto a editar</label>
							<select
								id="edit-prod-select"
								data-testid="edit-prod-select"
								value={selectedForEdit._id}
								onchange={(ev) => selectProductForEdit(ev.currentTarget.value)}
								class="wb-input"
							>
								{#each productosQuery.data ?? [] as prod (prod._id)}
									<option value={prod._id}>
										{prod.nombre} ({prod.imagenes.length}
										{prod.imagenes.length === 1 ? 'imagen' : 'imágenes'})
									</option>
								{/each}
							</select>
						</div>

						<form {...editForm.form} class="space-y-4">
							<div class="grid gap-3.5 sm:grid-cols-12">
								<div class="sm:col-span-8">
									<label for="edit-nombre" class="wb-label">Nombre</label>
									<input
										id="edit-nombre"
										{...editForm.field('nombre')}
										type="text"
										data-testid="edit-arch-nombre"
										class="wb-input"
									/>
									{#if editForm.errors.nombre}
										<p class="wb-error">{editForm.errors.nombre}</p>
									{/if}
								</div>
								<div class="sm:col-span-4">
									<label for="edit-precio" class="wb-label">Precio (USD)</label>
									<input
										id="edit-precio"
										{...editForm.field('precio')}
										type="number"
										step="0.01"
										data-testid="edit-arch-precio"
										class="wb-input tabular-nums"
									/>
									{#if editForm.errors.precio}
										<p class="wb-error">{editForm.errors.precio}</p>
									{/if}
								</div>
							</div>

							<FileDropzone
								id="edit-arch-files"
								label="Imágenes guardadas + nuevas"
								hint="Añadir nuevas conserva las marcadas 'guardada'; quitar una y guardar la borra de _storage"
								fieldProps={editForm.field('imagenesIds')}
								files={editForm.files('imagenesIds')}
								error={editForm.errors.imagenesIds}
								formError={editForm.errors.$form}
								uploading={editForm.uploading}
								progress={editForm.progress()}
								maxTotalBytes={MAX_TOTAL_BYTES}
								onAbort={editForm.abortUpload}
								inputTestId="edit-arch-files"
								errorTestId="edit-arch-error-files"
								itemTestId="edit-arch-file-item"
								removeTestId="edit-arch-remove-file"
							/>

							{#if lastCleanupCheck}
								<p
									data-testid="edit-cleanup-result"
									class="rounded-lg border border-(--ok-border) bg-(--ok-bg) px-3 py-2 font-mono text-xs text-(--ok-ink)"
								>
									{lastCleanupCheck}
								</p>
							{/if}

							<div class="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
								<button
									type="submit"
									data-testid="edit-arch-submit"
									disabled={editForm.pending}
									class="wb-btn wb-btn-primary"
								>
									{editForm.pending ? 'Guardando cambios...' : 'Guardar edición en Convex'}
								</button>
							</div>
						</form>
					{:else}
						<p class="text-xs text-(--ink-secondary)">Cargando productos desde Convex...</p>
					{/if}
				</div>
			</FlipCard>

			<FlipCard
				title="Productos en _storage ({productosQuery.data?.length ?? 0})"
				badge="keepExisting"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · keepExisting + svexCleanupFiles"
				codeTabs={archivosEditServerTabs}
				bind:flipped={editServerFlipped}
				testIdPrefix="arch-edit-server"
				class="xl:col-span-7"
			>
				<div class="max-h-122.5 flex-1 overflow-y-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
							<tr class="border-b border-(--line) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Producto</th>
								<th class="px-3 py-2.5 font-medium">Archivos guardados</th>
								<th class="w-24 px-4 py-2.5 text-right font-medium">Editar</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each productosQuery.data ?? [] as item (item._id)}
								{@const isCurrent = selectedForEdit?._id === item._id}
								<tr
									class="transition-colors {isCurrent
										? 'bg-(--accent-soft)/50'
										: 'hover:bg-(--bg-subtle)'}"
								>
									<td class="px-4 py-2.5">
										<p class="font-medium text-(--ink-primary)">{item.nombre}</p>
										<p class="font-mono text-[11px] text-(--ink-muted) tabular-nums">
											${item.precio.toFixed(2)}
										</p>
									</td>
									<td class="px-3 py-2.5">
										{#if item.imagenes.length === 0}
											<span class="text-xs text-(--ink-muted)">Sin archivos</span>
										{:else}
											<div class="flex flex-wrap items-center gap-1.5">
												{#each item.imagenes as img (img.storageId)}
													{#if img.url}
														<img
															src={img.url}
															alt={item.nombre}
															class="h-7 w-7 rounded border border-(--line) object-cover"
														/>
													{/if}
												{/each}
												<span class="font-mono text-[11px] text-(--ink-secondary) tabular-nums">
													{item.imagenes.length} en _storage
												</span>
											</div>
										{/if}
									</td>
									<td class="px-4 py-2.5 text-right">
										<button
											type="button"
											onclick={() => selectProductForEdit(item._id)}
											class="wb-btn wb-btn-sm {isCurrent ? 'wb-btn-accent' : 'wb-btn-secondary'}"
										>
											{isCurrent ? 'Activo' : 'Cargar'}
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>
		</div>

		<!-- ESCENARIO 3: Auditoría de seguridad en vivo (6 ataques reales ↔ svexUploads) -->
	{:else}
		<!-- Barra superior compacta de resumen de auditoría -->
		<section class="wb-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
			<div class="flex flex-wrap items-center gap-4">
				<span class="font-medium text-(--ink-primary)">Auditoría en vivo</span>
				<span class="text-(--ink-secondary)">
					Verificados:
					<strong class="font-mono text-(--ok-ink) tabular-nums">
						{passedAttacksCount}/{attacksMeta.length}
					</strong>
				</span>
				<span class="hidden text-(--ink-muted) md:inline">
					Cada prueba sube un payload real a Convex y confirma <code>
						existeEnStorage === false
					</code>.
				</span>
			</div>
			<button
				type="button"
				data-testid="btn-run-all-attacks"
				disabled={runningAll}
				onclick={runAllAttacks}
				class="wb-btn wb-btn-primary wb-btn-sm"
			>
				<Icon name="play" size={13} />
				<span>{runningAll ? 'Ejecutando los 6 checks...' : 'Ejecutar los 6 checks'}</span>
			</button>
		</section>

		<div class="grid items-start gap-5 xl:grid-cols-12">
			<FlipCard
				title="Matriz de 6 ataques reales ({passedAttacksCount}/6)"
				badge="Convex real"
				frontLabel="Pruebas"
				backLabel="Cliente"
				codeTitle="Cliente · SHA-256 + svexUpload"
				codeTabs={archivosSecurityClientTabs}
				bind:flipped={secClientFlipped}
				testIdPrefix="arch-sec-client"
				class="xl:col-span-7"
			>
				<div class="overflow-x-auto">
					<table class="w-full border-collapse text-left text-[13px]">
						<thead>
							<tr class="border-b border-(--line) bg-(--bg-subtle) text-xs text-(--ink-muted)">
								<th class="px-4 py-2.5 font-medium">Vector</th>
								<th class="px-3 py-2.5 font-medium">Resultado</th>
								<th class="w-24 px-3 py-2.5 font-medium">Estado</th>
								<th class="w-24 px-4 py-2.5 text-right font-medium">Acción</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-(--line)">
							{#each attacksMeta as item (item.key)}
								{@const res = labResults[item.key]}
								<tr data-testid="attack-card-{item.key}" class="hover:bg-(--bg-subtle)">
									<td class="px-4 py-3 align-top">
										<div class="font-medium text-(--ink-primary)">{item.title}</div>
										<div class="mt-0.5 text-xs text-(--ink-secondary)">{item.summary}</div>
									</td>
									<td class="px-3 py-3 align-top">
										<p
											data-testid="attack-detail-{item.key}"
											class="font-mono text-[11px] leading-relaxed text-(--ink-secondary)"
										>
											{res.detail}
										</p>
									</td>
									<td class="px-3 py-3 align-top">
										<span
											data-testid="attack-status-{item.key}"
											class="inline-flex items-center gap-1.5 font-mono text-xs font-medium {res.status ===
											'pass'
												? 'text-(--ok-ink)'
												: res.status === 'fail'
													? 'text-(--err-ink)'
													: res.status === 'running'
														? 'text-(--accent)'
														: 'text-(--ink-muted)'}"
										>
											<span
												class="h-1.5 w-1.5 rounded-full {res.status === 'pass'
													? 'bg-(--ok-ink)'
													: res.status === 'fail'
														? 'bg-(--err-ink)'
														: res.status === 'running'
															? 'bg-(--accent)'
															: 'bg-(--ink-muted)/40'}"
											></span>
											{res.status === 'pass'
												? 'Seguro'
												: res.status === 'fail'
													? 'Fallo'
													: res.status === 'running'
														? 'Probando'
														: 'Pendiente'}
										</span>
									</td>
									<td class="px-4 py-3 text-right align-top">
										<button
											type="button"
											data-testid="btn-attack-{item.key}"
											disabled={res.status === 'running' || runningAll}
											onclick={() => runAttack(item.key)}
											class="wb-btn wb-btn-secondary wb-btn-sm"
										>
											Probar
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</FlipCard>

			<FlipCard
				title="Evidencia svex_upload_guard ({uploadsQuery.data?.length ?? 0})"
				badge="_storage"
				frontLabel="Tabla"
				backLabel="Convex"
				codeTitle="Servidor · svexValid + HTTP Action"
				codeTabs={archivosSecurityServerTabs}
				bind:flipped={secServerFlipped}
				testIdPrefix="arch-sec-server"
				class="xl:col-span-5"
			>
				{#if (uploadsQuery.data?.length ?? 0) === 0}
					<div class="flex flex-1 items-center justify-center px-6 py-12 text-center">
						<p class="max-w-xs text-xs leading-relaxed text-(--ink-secondary)">
							Ejecuta cualquiera de los 6 checks a la izquierda para auditar en vivo cómo Convex
							rechaza y limpia archivos de <code>_storage</code>.
						</p>
					</div>
				{:else}
					<div class="max-h-122.5 flex-1 overflow-y-auto">
						<table class="w-full border-collapse text-left text-xs">
							<thead class="sticky top-0 z-10 bg-(--bg-subtle)">
								<tr class="border-b border-(--line) text-(--ink-muted)">
									<th class="px-3.5 py-2 font-medium">Storage ID</th>
									<th class="px-2.5 py-2 font-medium">Estado</th>
									<th class="px-3.5 py-2 text-right font-medium">_storage</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-(--line)">
								{#each uploadsQuery.data ?? [] as row (row._id)}
									<tr class="hover:bg-(--bg-subtle)">
										<td class="px-3.5 py-2 font-mono text-[11px] text-(--ink-primary)">
											{row.storageId.slice(0, 12)}…
										</td>
										<td class="px-2.5 py-2 font-mono text-[11px] text-(--ink-secondary)">
											{row.status}
										</td>
										<td class="px-3.5 py-2 text-right font-mono text-[11px]">
											<span
												class={row.existsInStorage ? 'text-(--ink-secondary)' : 'text-(--ok-ink)'}
											>
												{row.existsInStorage ? 'presente' : 'borrado'}
											</span>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</FlipCard>
		</div>
	{/if}
</div>
