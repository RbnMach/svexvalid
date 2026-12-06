<script lang="ts">
	import { animate, createTimeline, spring, svg, type Timeline } from 'animejs';
	import * as v from 'valibot';
	import { resolve } from '$app/paths';
	import { svexValid, type SvexValidateMode } from '#lib';
	import type { ValidatorLib } from './guideData.js';
	import { prefersReducedMotion } from './motion.js';
	import { tokenizeCode } from './syntax.js';

	const {
		lib = 'valibot'
	}: {
		lib: ValidatorLib;
	} = $props();

	// =========================================================================
	// PASO 1 · Ejemplo REAL con svexValid() (datos simples, sin archivos)
	// =========================================================================
	const demoProductoSchema = v.object({
		nombre: v.pipe(v.string('Escribe un nombre'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
		precio: v.pipe(v.number('Ingresa un precio'), v.minValue(1, 'Debe ser mayor o igual a 1'))
	});

	let basicLastOutput = $state<string | null>(null);
	const basicForm = svexValid(demoProductoSchema, {
		initial: { nombre: '', precio: 49 },
		validateOn: 'auto',
		resetOnSuccess: false,
		onSuccess(validData) {
			basicLastOutput = JSON.stringify(validData);
		}
	});

	// Animación continua de Paso 1 (flujo Input -> Esquema -> Convex + línea de código iluminada)
	let s1Wire1 = $state<SVGPathElement | null>(null);
	let s1Wire2 = $state<SVGPathElement | null>(null);
	let s1Packet = $state<SVGGElement | null>(null);
	let s1Stage = $state<0 | 1 | 2>(0);

	const s1CodeLines = $derived.by(() => {
		const schemaLine =
			lib === 'valibot'
				? `const schema = v.object({ nombre: v.pipe(v.string(), v.trim(), v.minLength(3)) });`
				: `const schema = z.object({ nombre: z.string().trim().min(3) });`;
		return [
			{ tag: 'Cliente', code: `const f = svexValid(schema, api.productos.crear);` },
			{ tag: 'Esquema', code: schemaLine },
			{ tag: 'Convex', code: `const data = await svexValid(schema, args); // 0 config extra` }
		];
	});

	$effect(() => {
		const w1 = s1Wire1;
		const w2 = s1Wire2;
		const pkt = s1Packet;
		if (!w1 || !w2 || !pkt) return;

		if (prefersReducedMotion()) {
			s1Stage = 2;
			pkt.style.transform = 'translate(380px, 0px)';
			return;
		}

		const d1 = svg.createDrawable(w1);
		const d2 = svg.createDrawable(w2);
		const tl: Timeline = createTimeline({ loop: true, defaults: { ease: 'outExpo' } });

		tl.call(() => {
			s1Stage = 0;
		}, 0)
			.add(d1, { draw: ['0 0', '0 1'], duration: 680 }, 120)
			.add(pkt, { translateX: [0, 190], opacity: [0, 1, 1], duration: 760 }, 120)
			.call(() => {
				s1Stage = 1;
			}, 950)
			.add(d2, { draw: ['0 0', '0 1'], duration: 680 }, 1500)
			.add(pkt, { translateX: [190, 380], duration: 760 }, 1500)
			.call(() => {
				s1Stage = 2;
			}, 2300)
			.add(pkt, { opacity: [1, 0], duration: 300 }, 3100)
			.add(d1, { draw: ['0 1', '1 1'], duration: 300 }, 3100)
			.add(d2, { draw: ['0 1', '1 1'], duration: 300 }, 3100);

		return () => {
			tl.revert();
		};
	});

	// =========================================================================
	// PASO 2 · Ejemplo REAL sin <form> con los 5 modos (auto, live, blur, submit, eager)
	// =========================================================================
	const demoSoloCampoSchema = v.object({
		titulo: v.pipe(v.string('Escribe un título'), v.trim(), v.minLength(4, 'Mínimo 4 caracteres'))
	});

	let selectedMode = $state<SvexValidateMode>('auto');
	let modeStatusEl = $state<HTMLSpanElement | null>(null);
	let modeLastSubmit = $state<string | null>(null);

	const modeForm = svexValid(demoSoloCampoSchema, {
		initial: { titulo: '' },
		validateOn: () => selectedMode,
		debounce: 180,
		resetOnSuccess: false,
		onSuccess(data) {
			modeLastSubmit = `Validado sin <form>: "${data.titulo}"`;
		}
	});

	const modeDescriptions: Record<SvexValidateMode, string> = {
		auto: 'Por defecto: silencioso al inicio, valida al salir del campo si lo editaste y limpia errores en 0 ms.',
		live: 'Valida continuamente mientras escribes (con debounce en errores nuevos y 0 ms al corregir).',
		blur: 'Solo valida cuando sales del campo o envías; no interrumpe mientras escribes.',
		submit: 'Espera hasta que llames a submit() o validate().',
		eager:
			'Valida inmediatamente al cargar y en cada cambio (0 ms). Ideal para botones disabled={!f.valid}.'
	};

	const modeCodeLines = $derived(
		tokenizeCode(
			`// 0 etiquetas <form>: funciona en cualquier input suelto\nconst f = svexValid(schema, { validateOn: '${selectedMode}' });\n// <input {...f.field('titulo')} />  ->  valid: ${String(modeForm.valid)}`
		)
	);

	// Pulso físico animejs cada vez que cambia el estado real de validación en Paso 2
	$effect(() => {
		void selectedMode;
		void modeForm.valid;
		void modeForm.errors.titulo;
		const el = modeStatusEl;
		if (!el || prefersReducedMotion()) return;
		const anim = animate(el, {
			scale: [0.97, 1],
			duration: 280,
			ease: spring({ bounce: 0.35 })
		});
		return () => {
			anim.revert();
		};
	});

	// =========================================================================
	// PASO 3 · Guard de archivos (...svexTables en schema.ts) explicado desde cero
	// =========================================================================
	type GuardCase = 'valid' | 'fake-svg' | 'external';
	let guardCase = $state<GuardCase>('valid');
	let guardStage = $state<0 | 1 | 2 | 3>(0);

	let gWire1 = $state<SVGPathElement | null>(null);
	let gWire2 = $state<SVGPathElement | null>(null);
	let gWire3 = $state<SVGPathElement | null>(null);
	let gPacket = $state<SVGGElement | null>(null);

	const guardInfo = $derived.by(() => {
		if (guardCase === 'valid') {
			return {
				color: '#17c964',
				ticket: 'pendiente -> confirmado',
				storage: 'Conservado en Convex',
				summary:
					'La foto sube a _storage, svex_upload_guard anota peso + SHA-256 + magic bytes PNG y res.commit() la confirma al guardar.'
			};
		}
		if (guardCase === 'fake-svg') {
			return {
				color: '#f31260',
				ticket: 'pendiente -> borrado',
				storage: 'Eliminado automáticamente',
				summary:
					'Aunque el archivo se llame foto.png, svexValid() lee sus bytes reales (<svg>), rechaza la mutation y borra el archivo para dejar 0 basura.'
			};
		}
		return {
			color: '#22d3ee',
			ticket: 'Sin registro en guard',
			storage: 'Intacto (jamás se borra)',
			summary:
				'Si tu servidor sube facturas o backups directo a Convex fuera de svexvalid, no están en svex_upload_guard y jamás pueden ser borrados.'
		};
	});

	const guardCodeSteps = [
		{
			tag: '1. schema.ts',
			code: `export default defineSchema({ ...svexTables, productos: defineTable(...) });`
		},
		{
			tag: '2. Al subir',
			code: `await svexRegisterUpload(ctx, args); // guarda peso, sha256 y magic bytes`
		},
		{
			tag: '3. Al guardar',
			code: `const res = await svexValid(ctx, productoSchema, args); // guard activo`
		},
		{
			tag: '4. Confirmar',
			code: `await res.commit(); // pendiente -> confirmado (o { guard: false } si no lo usas)`
		}
	] as const;

	// Animación continua de flujo de archivos en Paso 3 (animejs v5)
	$effect(() => {
		const mode = guardCase;
		const w1 = gWire1;
		const w2 = gWire2;
		const w3 = gWire3;
		const pkt = gPacket;
		if (!w1 || !w2 || !w3 || !pkt) return;

		if (prefersReducedMotion()) {
			guardStage = mode === 'valid' ? 3 : 2;
			pkt.style.transform = mode === 'valid' ? 'translate(468px, 0px)' : 'translate(312px, 0px)';
			return;
		}

		const d1 = svg.createDrawable(w1);
		const d2 = svg.createDrawable(w2);
		const d3 = svg.createDrawable(w3);
		const tl: Timeline = createTimeline({ loop: true, defaults: { ease: 'outExpo' } });

		tl.call(() => {
			guardStage = 0;
		}, 0)
			.add(d1, { draw: ['0 0', '0 1'], duration: 550 }, 100)
			.add(pkt, { translateX: [0, 156], opacity: [0, 1, 1], duration: 600 }, 100)
			.call(() => {
				guardStage = 1;
			}, 750)
			.add(d2, { draw: ['0 0', '0 1'], duration: 550 }, 1200)
			.add(pkt, { translateX: [156, 312], duration: 600 }, 1200)
			.call(() => {
				guardStage = 2;
			}, 1850);

		if (mode === 'valid') {
			tl.add(d3, { draw: ['0 0', '0 1'], duration: 550 }, 2350)
				.add(pkt, { translateX: [312, 468], duration: 600 }, 2350)
				.call(() => {
					guardStage = 3;
				}, 3000)
				.add(pkt, { opacity: [1, 0], duration: 300 }, 3700)
				.add(d1, { draw: ['0 1', '1 1'], duration: 300 }, 3700)
				.add(d2, { draw: ['0 1', '1 1'], duration: 300 }, 3700)
				.add(d3, { draw: ['0 1', '1 1'], duration: 300 }, 3700);
		} else {
			tl.add(d3, { draw: ['0 0', '0 0'], duration: 100 }, 2350)
				.add(pkt, { translateX: [312, 298, 326, 312], duration: 420, ease: 'outQuad' }, 2380)
				.add(pkt, { opacity: [1, 0], duration: 350 }, 3200)
				.add(d1, { draw: ['0 1', '1 1'], duration: 350 }, 3200)
				.add(d2, { draw: ['0 1', '1 1'], duration: 350 }, 3200);
		}

		return () => {
			tl.revert();
		};
	});

	// =========================================================================
	// PASO 4 · Casos avanzados (keepExisting, .for(id), tiempo real)
	// =========================================================================
	type AdvKey = 'keep' | 'for' | 'realtime';
	let advKey = $state<AdvKey>('keep');
	let advPanelEl = $state<HTMLDivElement | null>(null);

	const advContent = $derived.by(() => {
		if (advKey === 'keep') {
			return {
				title: 'Editar fotos sin re-subir ni dejar huérfanos',
				explain:
					'Al editar un registro, keepExisting conserva las imágenes previas y svexCleanupFiles borra de _storage únicamente las que quitaste.',
				href: '/archivos' as const,
				hrefLabel: 'Abrir demo completo de archivos y seguridad',
				code: `const res = await svexValid(ctx, productoSchema, args, {
  keepExisting: prev.imagenesIds
});
if (!res.ok) return res.error;
await ctx.db.patch(args.id, res.data);
await res.commit();
await svexCleanupFiles(ctx, prev.imagenesIds, res.data.imagenesIds);`
			};
		}
		if (advKey === 'for') {
			return {
				title: 'Listas editables con errores aislados por fila (.for)',
				explain:
					'Una única instancia svexValid() controla decenas de filas independientes. Si falla la fila 1, las demás siguen intactas.',
				href: '/lista-for' as const,
				hrefLabel: 'Abrir demo de listas .for(id)',
				code: `const editarFila = svexValid(productoSchema, api.productos.editar);

// Dentro de {#each productos as item (item._id)}
{@const row = editarFila.for(item._id, { initial: item, extra: { id: item._id } })}
<input {...row.field('nombre')} />
{#if row.errors.nombre}<p>{row.errors.nombre}</p>{/if}`
			};
		}
		return {
			title: 'Tiempo real multi-pestaña sin perder borradores',
			explain:
				'Cuando initial: () => doc viene de useQuery, actualiza automáticamente si no editaste, o enciende hasServerUpdate para proteger tu borrador.',
			href: '/lista-for' as const,
			hrefLabel: 'Abrir demo de tiempo real',
			code: `const editor = svexValid(productoSchema, api.productos.editar, {
  initial: () => docEnVivo
});

{#if editor.hasServerUpdate}
  <button onclick={() => editor.syncServerData()}>Aplicar cambios externos</button>
{/if}`
		};
	});

	const advLines = $derived(tokenizeCode(advContent.code));

	$effect(() => {
		void advKey;
		const el = advPanelEl;
		if (!el || prefersReducedMotion()) return;
		const anim = animate(el, {
			opacity: [0.65, 1],
			translateY: [6, 0],
			duration: 280,
			ease: 'outExpo'
		});
		return () => {
			anim.revert();
		};
	});

	// =========================================================================
	// Animación al hacer scroll con IntersectionObserver + animejs v5
	// =========================================================================
	let stepsContainerEl = $state<HTMLDivElement | null>(null);

	$effect(() => {
		const container = stepsContainerEl;
		if (!container || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;

		const blocks = Array.from(container.querySelectorAll<HTMLElement>('[data-scroll-step]'));
		const seen = new WeakSet<HTMLElement>();

		const io = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const target = entry.target as HTMLElement;
					if (entry.isIntersecting && !seen.has(target)) {
						seen.add(target);
						animate(target, {
							opacity: [0.45, 1],
							translateY: [24, 0],
							duration: 520,
							ease: 'outExpo'
						});
					}
				}
			},
			{ threshold: 0.14 }
		);

		for (const b of blocks) io.observe(b);
		return () => io.disconnect();
	});
</script>

<div
	id="pasos"
	bind:this={stepsContainerEl}
	class="mx-auto max-w-5xl space-y-20 px-4 py-16 sm:px-6 sm:py-20"
>
	<!-- ======================================================================= -->
	<!-- PASO 1 · BÁSICO (SIN ARCHIVOS · 0 CONFIG EXTRA)                         -->
	<!-- ======================================================================= -->
	<section data-scroll-step data-testid="step-basic" class="scroll-mt-20 space-y-6">
		<div class="max-w-2xl">
			<div class="font-mono text-xs font-semibold text-(--hui-cyan)">
				Paso 1 · Básico (sin archivos)
			</div>
			<h2
				class="font-display mt-1.5 text-2xl font-bold tracking-tight text-(--hui-ink) sm:text-3xl"
			>
				Valida texto y números sin configuración extra
			</h2>
			<p class="mt-2 text-sm leading-relaxed text-(--hui-ink-secondary)">
				Si solo validas datos normales (texto, precios, fechas, selects), <strong>
					no necesitas tocar
					<code>convex/schema.ts</code>
				</strong>. Escribes tu esquema una vez y llamas a
				<code>svexValid()</code> en Svelte 5 y en Convex.
			</p>
		</div>

		<!-- Flujo animado + código sincronizado -->
		<div class="hui-card overflow-hidden">
			<div class="border-b border-(--hui-border) bg-black/50 px-5 py-5">
				<svg viewBox="0 0 560 96" class="h-auto w-full" aria-label="Flujo básico de datos">
					<path
						d="M 140 48 L 210 48"
						stroke="rgba(255,255,255,0.14)"
						stroke-width="2"
						stroke-dasharray="4 4"
						fill="none"
					/>
					<path
						d="M 350 48 L 420 48"
						stroke="rgba(255,255,255,0.14)"
						stroke-width="2"
						stroke-dasharray="4 4"
						fill="none"
					/>
					<path
						bind:this={s1Wire1}
						d="M 140 48 L 210 48"
						stroke="#338ef7"
						stroke-width="2.6"
						fill="none"
					/>
					<path
						bind:this={s1Wire2}
						d="M 350 48 L 420 48"
						stroke="#17c964"
						stroke-width="2.6"
						fill="none"
					/>

					<g bind:this={s1Packet}>
						<circle cx="90" cy="48" r="7.5" fill="#03050a" stroke="#17c964" stroke-width="2.2" />
						<circle cx="90" cy="48" r="2.8" fill="#17c964" />
					</g>

					<rect
						x="16"
						y="18"
						width="124"
						height="60"
						rx="12"
						fill="#0a1122"
						stroke={s1Stage === 0 ? '#338ef7' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.5"
					/>
					<text
						x="78"
						y="45"
						text-anchor="middle"
						fill="#f8fafc"
						font-size="11.5"
						font-weight="600"
						font-family="var(--font-sans)"
					>
						Input Svelte
					</text>
					<text
						x="78"
						y="62"
						text-anchor="middle"
						fill="#22d3ee"
						font-size="9.5"
						font-family="var(--font-mono)"
					>
						"Teclado 75%"
					</text>

					<rect
						x="210"
						y="18"
						width="140"
						height="60"
						rx="12"
						fill="#0d162a"
						stroke={s1Stage === 1 ? '#338ef7' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.5"
					/>
					<text
						x="280"
						y="45"
						text-anchor="middle"
						fill="#f8fafc"
						font-size="11.5"
						font-weight="600"
						font-family="var(--font-sans)"
					>
						Esquema único
					</text>
					<text
						x="280"
						y="62"
						text-anchor="middle"
						fill="#a1b0c8"
						font-size="9.5"
						font-family="var(--font-mono)"
					>
						{lib === 'valibot' ? 'Valibot v1' : 'Zod v4'}
					</text>

					<rect
						x="420"
						y="18"
						width="124"
						height="60"
						rx="12"
						fill="#0a1122"
						stroke={s1Stage === 2 ? '#17c964' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.5"
					/>
					<text
						x="482"
						y="45"
						text-anchor="middle"
						fill="#f8fafc"
						font-size="11.5"
						font-weight="600"
						font-family="var(--font-sans)"
					>
						Convex DB
					</text>
					<text
						x="482"
						y="62"
						text-anchor="middle"
						fill="#17c964"
						font-size="9.5"
						font-family="var(--font-mono)"
					>
						Dato limpio ok
					</text>
				</svg>
			</div>

			<!-- 3 líneas sincronizadas -->
			<div class="divide-y divide-(--hui-border) bg-(--syn-bg) text-xs">
				{#each s1CodeLines as row, i (row.tag)}
					{@const toks = tokenizeCode(row.code)[0] ?? []}
					<div
						class="flex items-center gap-3 px-5 py-2.5 transition-colors {s1Stage === i
							? 'bg-(--hui-blue-soft)/65 opacity-100'
							: 'opacity-55'}"
					>
						<span class="w-16 shrink-0 font-mono text-[11px] font-semibold text-(--hui-cyan)">
							{row.tag}
						</span>
						<code class="overflow-x-auto font-mono whitespace-nowrap">
							{#each toks as t, ti (ti)}<span class="tok-{t.type}">{t.value}</span>{/each}
						</code>
					</div>
				{/each}
			</div>

			<!-- Ejemplo interactivo REAL con svexValid() -->
			<div class="border-t border-(--hui-border) bg-white/3 p-5">
				<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
					<span class="font-mono text-xs font-semibold text-(--hui-ink)">
						Pruébalo en vivo (ejemplo real con svexValid)
					</span>
					<a
						href={resolve('/formulario')}
						class="font-mono text-[11px] text-(--hui-cyan) hover:underline"
					>
						Ver versión conectada a Convex →
					</a>
				</div>

				<form {...basicForm.form} class="grid gap-3 sm:grid-cols-12 sm:items-start">
					<div class="sm:col-span-5">
						<input
							{...basicForm.field('nombre')}
							data-testid="step1-nombre"
							placeholder="Nombre del producto (mín. 3 letras)"
							class="hui-input"
						/>
						{#if basicForm.errors.nombre}
							<p
								data-testid="step1-err-nombre"
								class="mt-1.5 text-xs font-medium text-(--hui-danger)"
							>
								{basicForm.errors.nombre}
							</p>
						{/if}
					</div>
					<div class="sm:col-span-4">
						<input
							{...basicForm.field('precio')}
							type="number"
							data-testid="step1-precio"
							placeholder="Precio (>= 1)"
							class="hui-input"
						/>
						{#if basicForm.errors.precio}
							<p class="mt-1.5 text-xs font-medium text-(--hui-danger)">
								{basicForm.errors.precio}
							</p>
						{/if}
					</div>
					<div class="sm:col-span-3">
						<button type="submit" data-testid="step1-submit" class="hui-btn hui-btn-primary w-full">
							Probar envío
						</button>
					</div>
				</form>

				{#if basicLastOutput}
					<div
						data-testid="step1-output"
						class="mt-3 rounded-xl border border-(--hui-emerald-border) bg-(--hui-emerald-soft) px-3.5 py-2 font-mono text-xs text-(--hui-emerald)"
					>
						Payload validado listo para Convex: {basicLastOutput}
					</div>
				{/if}
			</div>
		</div>
	</section>

	<!-- ======================================================================= -->
	<!-- PASO 2 · SIN <form> Y LOS 5 MODOS (auto, live, blur, submit, eager)     -->
	<!-- ======================================================================= -->
	<section data-scroll-step data-testid="step-modes" class="scroll-mt-20 space-y-6">
		<div class="max-w-2xl">
			<div class="font-mono text-xs font-semibold text-(--hui-blue-bright)">
				Paso 2 · Sin &lt;form&gt; y 5 modos reactivos
			</div>
			<h2
				class="font-display mt-1.5 text-2xl font-bold tracking-tight text-(--hui-ink) sm:text-3xl"
			>
				Valida cualquier input suelto y elige el momento exacto
			</h2>
			<p class="mt-2 text-sm leading-relaxed text-(--hui-ink-secondary)">
				<code>svexvalid</code> no depende de formularios HTML. Además cuenta con
				<strong>5 modos de validación</strong> — incluyendo <code>eager</code>, que valida desde el
				inicio para botones <code>disabled=&#123;!f.valid&#125;</code> o checklists en vivo.
			</p>
		</div>

		<div class="hui-card overflow-hidden">
			<!-- Selector de los 5 modos reales -->
			<div class="border-b border-(--hui-border) bg-white/3 p-5">
				<div class="flex flex-wrap items-center gap-1.5">
					{#each ['auto', 'live', 'blur', 'submit', 'eager'] as m (m)}
						{@const active = selectedMode === m}
						<button
							type="button"
							data-testid="step2-mode-{m}"
							onclick={() => {
								selectedMode = m as SvexValidateMode;
								modeLastSubmit = null;
							}}
							class="cursor-pointer rounded-full border px-3.5 py-1.5 font-mono text-xs font-semibold transition-all {active
								? 'border-(--hui-blue-border) bg-(--hui-blue) text-white'
								: 'border-(--hui-border-strong) bg-white/4 text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
						>
							{m}
						</button>
					{/each}
				</div>
				<p class="mt-3 text-xs leading-relaxed text-(--hui-ink-secondary)">
					<strong class="font-mono text-(--hui-ink)">{selectedMode}:</strong>
					{modeDescriptions[selectedMode]}
				</p>
			</div>

			<!-- Ejemplo interactivo REAL sin <form> -->
			<div class="grid divide-y divide-(--hui-border) lg:grid-cols-12 lg:divide-x lg:divide-y-0">
				<div class="min-w-0 space-y-3 p-5 lg:col-span-6">
					<div class="flex items-center justify-between text-xs">
						<span class="font-mono text-(--hui-ink-secondary)">
							Input suelto (0 etiquetas &lt;form&gt;)
						</span>
						<span
							bind:this={modeStatusEl}
							data-testid="step2-valid-pill"
							class="rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold {modeForm.valid
								? 'border-(--hui-emerald-border) bg-(--hui-emerald-soft) text-(--hui-emerald)'
								: 'border-(--hui-danger-border) bg-(--hui-danger-soft) text-(--hui-danger)'}"
						>
							valid: {String(modeForm.valid)}
						</span>
					</div>

					<div class="flex gap-2">
						<input
							{...modeForm.field('titulo')}
							data-testid="step2-input"
							placeholder="Escribe mínimo 4 caracteres..."
							class="hui-input flex-1"
						/>
						<button
							type="button"
							data-testid="step2-submit"
							onclick={() => void modeForm.submit()}
							class="hui-btn hui-btn-primary hui-btn-sm h-10 shrink-0"
						>
							submit()
						</button>
					</div>

					{#if modeForm.errors.titulo}
						<p data-testid="step2-error" class="text-xs font-medium text-(--hui-danger)">
							{modeForm.errors.titulo}
						</p>
					{:else if modeLastSubmit}
						<p data-testid="step2-ok" class="text-xs font-medium text-(--hui-emerald)">
							{modeLastSubmit}
						</p>
					{/if}
				</div>

				<div class="min-w-0 bg-(--syn-bg) p-5 lg:col-span-6">
					<div class="mb-2 flex items-center justify-between text-[11px]">
						<span class="font-mono text-(--hui-cyan)">Código reactivo</span>
						<a
							href={resolve('/sin-form')}
							class="font-mono text-(--hui-ink-secondary) hover:text-(--hui-ink)"
						>
							Abrir pruebas sin &lt;form&gt; →
						</a>
					</div>
					<pre class="overflow-x-auto font-mono text-xs leading-[1.7]"><code
							>{#each modeCodeLines as line, i (i)}<span class="block"
									>{#each line as tok, ti (ti)}<span class="tok-{tok.type}">{tok.value}</span
										>{/each}</span
								>{/each}</code
						></pre>
				</div>
			</div>
		</div>
	</section>

	<!-- ======================================================================= -->
	<!-- PASO 3 · ARCHIVOS: EXPLICACIÓN CLARA DE ...svexTables EN schema.ts      -->
	<!-- ======================================================================= -->
	<section data-scroll-step data-testid="step-files-guard" class="scroll-mt-20 space-y-6">
		<div class="max-w-3xl">
			<div class="font-mono text-xs font-semibold text-(--hui-emerald)">
				Paso 3 · Solo si tu app sube archivos o imágenes
			</div>
			<h2
				class="font-display mt-1.5 text-2xl font-bold tracking-tight text-(--hui-ink) sm:text-3xl"
			>
				¿Por qué agregar <code>...svexTables</code> en <code>convex/schema.ts</code>?
			</h2>
			<p class="mt-2.5 text-sm leading-relaxed text-(--hui-ink-secondary)">
				En Convex, el navegador sube la foto a <strong>Storage</strong> antes de guardar tu
				registro. Si el usuario cierra la pestaña o alguien sube un <code>.svg</code> malicioso
				renombrado a
				<code>.png</code>, ese archivo quedaría ocupando espacio sin control.
			</p>
			<p class="mt-2 text-sm leading-relaxed text-(--hui-ink-secondary)">
				Al agregar <code>...svexTables</code> en <code>schema.ts</code>, <code>svexvalid</code> crea
				la tabla <code>svex_upload_guard</code>: una libreta automática que anota cada archivo
				subido como <strong>pendiente</strong>, verifica su peso, firma real (<em>magic bytes</em>)
				y dueño, lo marca <strong>confirmado</strong> al guardar y borra solo los inválidos o
				abandonados —
				<strong>sin tocar nunca otros archivos propios que tú subas directo a Convex</strong>.
			</p>
		</div>

		<div class="hui-card overflow-hidden">
			<!-- Selector de caso animado -->
			<div
				class="flex flex-wrap items-center justify-between gap-3 border-b border-(--hui-border) bg-white/3 px-5 py-3.5"
			>
				<span class="font-mono text-xs font-semibold text-(--hui-ink)">
					Prueba qué hace svex_upload_guard en cada caso:
				</span>
				<div class="flex flex-wrap gap-1.5">
					<button
						type="button"
						data-testid="step3-case-valid"
						onclick={() => (guardCase = 'valid')}
						class="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors {guardCase ===
						'valid'
							? 'border-(--hui-emerald-border) bg-(--hui-emerald-soft) text-(--hui-emerald)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary)'}"
					>
						Foto PNG válida
					</button>
					<button
						type="button"
						data-testid="step3-case-svg"
						onclick={() => (guardCase = 'fake-svg')}
						class="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors {guardCase ===
						'fake-svg'
							? 'border-(--hui-danger-border) bg-(--hui-danger-soft) text-(--hui-danger)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary)'}"
					>
						SVG falso (.png)
					</button>
					<button
						type="button"
						data-testid="step3-case-external"
						onclick={() => (guardCase = 'external')}
						class="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors {guardCase ===
						'external'
							? 'border-(--hui-cyan-border) bg-(--hui-cyan-soft) text-(--hui-cyan)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary)'}"
					>
						Archivo propio externo
					</button>
				</div>
			</div>

			<!-- Circuito animado de 4 pasos de subida de archivo (animejs v5) -->
			<div class="border-b border-(--hui-border) bg-black/55 px-4 py-6 sm:px-6">
				<svg
					viewBox="0 0 640 104"
					class="h-auto w-full"
					aria-label="Flujo animado de archivos con svex_upload_guard"
				>
					<path
						d="M 134 52 L 174 52"
						stroke="rgba(255,255,255,0.14)"
						stroke-width="2"
						stroke-dasharray="4 4"
						fill="none"
					/>
					<path
						d="M 290 52 L 330 52"
						stroke="rgba(255,255,255,0.14)"
						stroke-width="2"
						stroke-dasharray="4 4"
						fill="none"
					/>
					<path
						d="M 456 52 L 496 52"
						stroke="rgba(255,255,255,0.14)"
						stroke-width="2"
						stroke-dasharray="4 4"
						fill="none"
					/>

					<path
						bind:this={gWire1}
						d="M 134 52 L 174 52"
						stroke="#338ef7"
						stroke-width="2.6"
						fill="none"
					/>
					<path
						bind:this={gWire2}
						d="M 290 52 L 330 52"
						stroke={guardInfo.color}
						stroke-width="2.6"
						fill="none"
					/>
					<path
						bind:this={gWire3}
						d="M 456 52 L 496 52"
						stroke={guardInfo.color}
						stroke-width="2.6"
						fill="none"
					/>

					<g bind:this={gPacket}>
						<circle
							cx="80"
							cy="52"
							r="7.5"
							fill="#03050a"
							stroke={guardInfo.color}
							stroke-width="2.2"
						/>
						<circle cx="80" cy="52" r="2.8" fill={guardInfo.color} />
					</g>

					<rect
						x="14"
						y="20"
						width="120"
						height="64"
						rx="12"
						fill="#0a1122"
						stroke={guardStage === 0 ? '#338ef7' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.4"
					/>
					<text x="74" y="48" text-anchor="middle" fill="#f8fafc" font-size="11" font-weight="600">
						1. Archivo
					</text>
					<text
						x="74"
						y="65"
						text-anchor="middle"
						fill="#a1b0c8"
						font-size="9"
						font-family="var(--font-mono)"
					>
						{guardCase === 'valid'
							? 'foto.png'
							: guardCase === 'fake-svg'
								? 'malo.png'
								: 'factura.pdf'}
					</text>

					<rect
						x="174"
						y="20"
						width="116"
						height="64"
						rx="12"
						fill="#0a1122"
						stroke={guardStage === 1 ? '#338ef7' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.4"
					/>
					<text x="232" y="48" text-anchor="middle" fill="#f8fafc" font-size="11" font-weight="600">
						2. _storage
					</text>
					<text
						x="232"
						y="65"
						text-anchor="middle"
						fill="#22d3ee"
						font-size="9"
						font-family="var(--font-mono)"
					>
						storageId
					</text>

					<rect
						x="330"
						y="16"
						width="126"
						height="72"
						rx="12"
						fill="#0d162a"
						stroke={guardStage === 2 ? guardInfo.color : 'rgba(255,255,255,0.2)'}
						stroke-width="1.6"
					/>
					<text
						x="393"
						y="44"
						text-anchor="middle"
						fill="#f8fafc"
						font-size="10.5"
						font-weight="700"
						font-family="var(--font-mono)"
					>
						upload_guard
					</text>
					<text
						x="393"
						y="62"
						text-anchor="middle"
						fill={guardInfo.color}
						font-size="9"
						font-family="var(--font-mono)"
					>
						{guardInfo.ticket}
					</text>

					<rect
						x="496"
						y="20"
						width="130"
						height="64"
						rx="12"
						fill="#0a1122"
						stroke={guardStage === 3 ? '#17c964' : 'rgba(255,255,255,0.15)'}
						stroke-width="1.4"
					/>
					<text x="561" y="48" text-anchor="middle" fill="#f8fafc" font-size="11" font-weight="600">
						4. Convex DB
					</text>
					<text
						x="561"
						y="65"
						text-anchor="middle"
						fill={guardInfo.color}
						font-size="9"
						font-family="var(--font-mono)"
					>
						{guardInfo.storage}
					</text>
				</svg>

				<p
					data-testid="step3-summary"
					class="mt-3 text-center text-xs leading-relaxed text-(--hui-ink-secondary)"
				>
					{guardInfo.summary}
				</p>
			</div>

			<!-- Código paso a paso iluminado en sincronía -->
			<div class="divide-y divide-(--hui-border) bg-(--syn-bg) text-xs">
				{#each guardCodeSteps as row, i (row.tag)}
					{@const toks = tokenizeCode(row.code)[0] ?? []}
					<div
						class="flex items-center gap-3 px-5 py-2.5 transition-colors {guardStage === i
							? 'bg-(--hui-blue-soft)/60 opacity-100'
							: 'opacity-55'}"
					>
						<span class="w-24 shrink-0 font-mono text-[11px] font-semibold text-(--hui-emerald)">
							{row.tag}
						</span>
						<code class="overflow-x-auto font-mono whitespace-nowrap">
							{#each toks as t, ti (ti)}<span class="tok-{t.type}">{t.value}</span>{/each}
						</code>
					</div>
				{/each}
			</div>

			<div
				class="flex flex-wrap items-center justify-between gap-2 border-t border-(--hui-border) bg-white/3 px-5 py-3 text-xs"
			>
				<span class="text-(--hui-ink-muted)">
					¿No necesitas el guard en un endpoint puntual? Pasa <code>
						&#123; guard: false &#125;
					</code>.
				</span>
				<a
					href={resolve('/archivos')}
					class="font-mono text-[11px] text-(--hui-cyan) hover:underline"
				>
					Probar matriz de 6 ataques reales en Convex →
				</a>
			</div>
		</div>
	</section>

	<!-- ======================================================================= -->
	<!-- PASO 4 · AVANZADO (keepExisting, .for(id), Tiempo Real)                 -->
	<!-- ======================================================================= -->
	<section data-scroll-step data-testid="step-advanced" class="scroll-mt-20 space-y-6">
		<div class="flex flex-wrap items-end justify-between gap-4">
			<div class="max-w-2xl">
				<div class="font-mono text-xs font-semibold text-(--hui-violet)">
					Paso 4 · Nivel avanzado
				</div>
				<h2
					class="font-display mt-1.5 text-2xl font-bold tracking-tight text-(--hui-ink) sm:text-3xl"
				>
					Crece sin cambiar de librería
				</h2>
			</div>

			<div class="flex flex-wrap gap-1.5">
				{#each [{ id: 'keep' as const, label: 'Editar archivos' }, { id: 'for' as const, label: 'Listas .for(id)' }, { id: 'realtime' as const, label: 'Tiempo real' }] as tab (tab.id)}
					<button
						type="button"
						data-testid="step4-tab-{tab.id}"
						onclick={() => (advKey = tab.id)}
						class="cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors {advKey ===
						tab.id
							? 'border-(--hui-violet-border) bg-(--hui-violet-soft) text-(--hui-ink)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
					>
						{tab.label}
					</button>
				{/each}
			</div>
		</div>

		<div bind:this={advPanelEl} class="hui-card overflow-hidden">
			<div class="border-b border-(--hui-border) px-5 py-4">
				<h3 class="font-display text-base font-semibold text-(--hui-ink)">{advContent.title}</h3>
				<p class="mt-1 text-xs leading-relaxed text-(--hui-ink-secondary)">{advContent.explain}</p>
			</div>
			<pre class="overflow-x-auto bg-(--syn-bg) p-5 font-mono text-xs leading-[1.7]"><code
					>{#each advLines as line, i (i)}<span class="block"
							><span
								class="mr-3 inline-block w-4 text-right text-(--syn-gutter) tabular-nums select-none"
								>{i + 1}</span
							>{#each line as tok, ti (ti)}<span class="tok-{tok.type}">{tok.value}</span
								>{/each}</span
						>{/each}</code
				></pre>
			<div class="flex justify-end border-t border-(--hui-border) bg-white/3 px-5 py-3">
				<a
					href={resolve(advContent.href)}
					class="font-mono text-xs text-(--hui-cyan) hover:underline"
				>
					{advContent.hrefLabel} →
				</a>
			</div>
		</div>
	</section>
</div>
