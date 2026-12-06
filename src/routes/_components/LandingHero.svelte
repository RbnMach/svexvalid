<script lang="ts">
	import { animate, createTimeline, spring, svg, type Timeline } from 'animejs';
	import type { ValidatorLib } from './guideData.js';
	import Icon from './Icon.svelte';
	import { prefersReducedMotion } from './motion.js';
	import SvexLogo from './SvexLogo.svelte';
	import { tokenizeCode } from './syntax.js';

	let {
		lib = $bindable<ValidatorLib>('valibot')
	}: {
		lib: ValidatorLib;
	} = $props();

	type HeroFlowMode = 'valid' | 'rejected';

	let flowMode = $state<HeroFlowMode>('valid');
	let activeStage = $state<0 | 1 | 2>(0);
	let copiedInstall = $state(false);

	// Referencias DOM para la animación continua de animejs v5
	let wire1El = $state<SVGPathElement | null>(null);
	let wire2El = $state<SVGPathElement | null>(null);
	let packetEl = $state<SVGGElement | null>(null);
	let node0El = $state<SVGGElement | null>(null);
	let node1El = $state<SVGGElement | null>(null);
	let node2El = $state<SVGGElement | null>(null);
	let codeHighlightEl = $state<HTMLDivElement | null>(null);

	const installCmd = $derived(
		lib === 'valibot' ? 'npm install svexvalid valibot' : 'npm install svexvalid zod'
	);

	const syncedCodeSteps = $derived.by(() => {
		const isValibot = lib === 'valibot';
		if (flowMode === 'valid') {
			return [
				{
					label: '1. Cliente (Svelte 5)',
					code: `const p = svexValid(productoSchema, api.productos.crear);`
				},
				{
					label: '2. Esquema único',
					code: isValibot
						? `nombre: v.pipe(v.string(), v.trim(), v.minLength(3))`
						: `nombre: z.string().trim().min(3)`
				},
				{
					label: '3. Servidor (Convex)',
					code: `const res = await svexValid(ctx, productoSchema, args); // ok`
				}
			];
		}
		return [
			{
				label: '1. Cliente (Svelte 5)',
				code: `// Dato corto o archivo malicioso (malo.png con <svg>)`
			},
			{
				label: '2. svexValid() frena',
				code: `// Detecta error / magic bytes -> bloquea antes de guardar`
			},
			{
				label: '3. Protección Convex',
				code: `if (!res.ok) return res.error; // borra pendiente · 0 basura`
			}
		];
	});

	const accentColor = $derived(flowMode === 'valid' ? '#17c964' : '#f31260');

	async function copyInstall() {
		try {
			await navigator.clipboard.writeText(installCmd);
			copiedInstall = true;
			setTimeout(() => (copiedInstall = false), 1800);
		} catch {
			// Ignorar si clipboard no está disponible
		}
	}

	// Animación continua visible en bucle (animejs v5: createTimeline + svg.createDrawable + spring)
	// Mueve el paquete de datos continuamente y sincroniza el iluminado de líneas de código
	$effect(() => {
		const mode = flowMode;
		const w1 = wire1El;
		const w2 = wire2El;
		const pkt = packetEl;
		const n0 = node0El;
		const n1 = node1El;
		const n2 = node2El;

		if (!w1 || !w2 || !pkt || !n0 || !n1 || !n2) return;

		if (prefersReducedMotion()) {
			activeStage = mode === 'valid' ? 2 : 1;
			pkt.style.transform = mode === 'valid' ? 'translate(480px, 0px)' : 'translate(240px, 0px)';
			return;
		}

		const d1 = svg.createDrawable(w1);
		const d2 = svg.createDrawable(w2);

		const tl: Timeline = createTimeline({
			loop: true,
			defaults: { ease: 'outExpo' }
		});

		// Fase 1: Sale del Cliente (x=100) hacia svexValid() (x=340, dx=240)
		tl.call(() => {
			activeStage = 0;
		}, 0)
			.add(
				n0,
				{
					scale: [1, 1.05, 1],
					duration: 420,
					ease: spring({ bounce: 0.35 })
				},
				0
			)
			.add(d1, { draw: ['0 0', '0 1'], duration: 750 }, 150)
			.add(
				pkt,
				{
					translateX: [0, 240],
					opacity: [0, 1, 1],
					scale: [0.8, 1.1, 1],
					duration: 850
				},
				150
			)
			// Fase 2: Llega a svexValid() (esquema + magic bytes)
			.call(() => {
				activeStage = 1;
			}, 1050)
			.add(
				n1,
				{
					scale: [1, 1.07, 1],
					duration: 480,
					ease: spring({ bounce: 0.38 })
				},
				1050
			);

		if (mode === 'valid') {
			// Fase 3a: Pasa limpio hacia Convex (x=580, dx=480)
			tl.add(d2, { draw: ['0 0', '0 1'], duration: 750 }, 1650)
				.add(
					pkt,
					{
						translateX: [240, 480],
						duration: 850
					},
					1650
				)
				.call(() => {
					activeStage = 2;
				}, 2480)
				.add(
					n2,
					{
						scale: [1, 1.06, 1],
						duration: 480,
						ease: spring({ bounce: 0.35 })
					},
					2480
				)
				// Pausa breve visible y reinicio suave del ciclo
				.add(pkt, { opacity: [1, 0], duration: 350 }, 3350)
				.add(d1, { draw: ['0 1', '1 1'], duration: 350 }, 3350)
				.add(d2, { draw: ['0 1', '1 1'], duration: 350 }, 3350);
		} else {
			// Fase 3b: Bloqueo y rebote rojo de regreso al cliente (sin escribir en Convex)
			tl.add(d2, { draw: ['0 0', '0 0'], duration: 100 }, 1650)
				.add(
					pkt,
					{
						translateX: [240, 224, 254, 240],
						duration: 420,
						ease: 'outQuad'
					},
					1680
				)
				.call(() => {
					activeStage = 2;
				}, 2150)
				.add(
					pkt,
					{
						translateX: [240, 0],
						opacity: [1, 0.9, 0],
						duration: 820
					},
					2200
				)
				.add(d1, { draw: ['0 1', '0 0'], duration: 600 }, 2400);
		}

		return () => {
			tl.revert();
		};
	});

	// Barra de luz deslizante en el bloque de código sincronizada con activeStage
	$effect(() => {
		const idx = activeStage;
		const bar = codeHighlightEl;
		if (!bar) return;
		if (prefersReducedMotion()) {
			bar.style.transform = `translateY(${idx * 44}px)`;
			return;
		}
		const anim = animate(bar, {
			translateY: idx * 44,
			duration: 360,
			ease: spring({ bounce: 0.22 })
		});
		return () => {
			anim.revert();
		};
	});
</script>

<section
	id="flujo"
	aria-label="Presentación de svexvalid"
	data-testid="landing-hero"
	class="hui-aura-hero relative overflow-hidden border-b border-(--hui-border)"
>
	<div class="mx-auto max-w-5xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-20">
		<!-- Cabecera limpia y directa -->
		<div class="mx-auto max-w-3xl text-center">
			<div
				class="inline-flex items-center gap-2 rounded-full border border-(--hui-border-strong) bg-white/5 px-3.5 py-1.5 text-xs text-(--hui-ink-secondary)"
			>
				<SvexLogo size={16} variant="mark" />
				<span>Svelte 5 + Convex · Standard Schema v1</span>
			</div>

			<h1
				class="font-display mt-5 text-[34px] leading-[1.1] font-bold tracking-tight text-(--hui-ink) sm:text-[50px]"
			>
				Valida en cliente y Convex con un solo <span class="text-(--hui-cyan)">svexValid()</span>
			</h1>

			<p
				class="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-(--hui-ink-secondary) sm:text-base"
			>
				Escribe tus reglas una vez con <strong>Valibot v1</strong> o <strong>Zod v4</strong>. Valida
				al instante en Svelte 5 (con o sin <code>&lt;form&gt;</code>) y protege tus datos y archivos
				en el servidor sin archivos huérfanos.
			</p>

			<!-- Controles mínimos: Valibot/Zod + comando npm + CTA scroll -->
			<div class="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
				<div
					role="group"
					aria-label="Elegir librería de esquemas"
					class="inline-flex rounded-full border border-(--hui-border-strong) bg-white/5 p-1"
				>
					<button
						type="button"
						data-testid="guide-lib-valibot"
						aria-pressed={lib === 'valibot'}
						onclick={() => (lib = 'valibot')}
						class="h-8 cursor-pointer rounded-full px-4 font-mono text-xs font-semibold transition-all {lib ===
						'valibot'
							? 'bg-(--hui-blue) text-white'
							: 'text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
					>
						Valibot v1
					</button>
					<button
						type="button"
						data-testid="guide-lib-zod"
						aria-pressed={lib === 'zod'}
						onclick={() => (lib = 'zod')}
						class="h-8 cursor-pointer rounded-full px-4 font-mono text-xs font-semibold transition-all {lib ===
						'zod'
							? 'bg-(--hui-blue) text-white'
							: 'text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
					>
						Zod v4
					</button>
				</div>

				<div
					class="flex h-10 items-center gap-2.5 rounded-full border border-(--hui-border-strong) bg-black/55 px-4"
				>
					<Icon name="terminal" size={14} class="text-(--hui-cyan)" />
					<code data-testid="install-cmd" class="font-mono text-xs text-(--hui-ink)">
						{installCmd}
					</code>
					<button
						type="button"
						data-testid="btn-copy-install"
						onclick={copyInstall}
						class="cursor-pointer rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-(--hui-ink) transition-colors hover:bg-white/20"
					>
						{copiedInstall ? 'Copiado' : 'Copiar'}
					</button>
				</div>

				<a
					href="#pasos"
					data-testid="hero-cta-start"
					class="hui-btn hui-btn-primary hui-btn-sm h-10 px-5"
				>
					<span>Empezar paso a paso</span>
					<Icon name="arrow-right" size={13} />
				</a>
			</div>
		</div>

		<!-- Flujo resumido continuamente animado con animejs v5 + código sincronizado -->
		<div class="hui-card mt-10 overflow-hidden">
			<div
				class="flex flex-wrap items-center justify-between gap-3 border-b border-(--hui-border) bg-white/3 px-5 py-3"
			>
				<span class="font-mono text-xs font-semibold text-(--hui-ink)">
					Cómo actúa svexValid() en vivo
				</span>

				<div role="tablist" aria-label="Modo del flujo animado" class="flex gap-1.5">
					<button
						type="button"
						role="tab"
						aria-selected={flowMode === 'valid'}
						data-testid="hero-flow-valid"
						onclick={() => (flowMode = 'valid')}
						class="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors {flowMode ===
						'valid'
							? 'border-(--hui-emerald-border) bg-(--hui-emerald-soft) text-(--hui-emerald)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
					>
						Flujo válido
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={flowMode === 'rejected'}
						data-testid="hero-flow-rejected"
						onclick={() => (flowMode = 'rejected')}
						class="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors {flowMode ===
						'rejected'
							? 'border-(--hui-danger-border) bg-(--hui-danger-soft) text-(--hui-danger)'
							: 'border-(--hui-border) bg-white/4 text-(--hui-ink-secondary) hover:text-(--hui-ink)'}"
					>
						Dato / archivo bloqueado
					</button>
				</div>
			</div>

			<!-- Escenario SVG en movimiento continuo (animejs v5) -->
			<div class="border-b border-(--hui-border) bg-black/50 px-4 py-6 sm:px-8">
				<svg
					viewBox="0 0 680 128"
					class="h-auto w-full"
					role="img"
					aria-label="Animación continua del flujo de datos desde Svelte 5 pasando por svexValid hasta Convex"
				>
					<!-- Conductos base -->
					<path
						d="M 156 64 L 254 64"
						stroke="rgba(255,255,255,0.12)"
						stroke-width="2"
						stroke-dasharray="5 5"
						fill="none"
					/>
					<path
						d="M 426 64 L 524 64"
						stroke="rgba(255,255,255,0.12)"
						stroke-width="2"
						stroke-dasharray="5 5"
						fill="none"
					/>

					<!-- Conductos ópticos animados por animejs svg.createDrawable -->
					<path
						bind:this={wire1El}
						d="M 156 64 L 254 64"
						stroke="#338ef7"
						stroke-width="3"
						stroke-linecap="round"
						fill="none"
					/>
					<path
						bind:this={wire2El}
						d="M 426 64 L 524 64"
						stroke={accentColor}
						stroke-width="3"
						stroke-linecap="round"
						fill="none"
					/>

					<!-- Paquete luminoso viajero detrás de los nodos opacos (x=100 -> x=340 -> x=580) -->
					<g bind:this={packetEl}>
						<circle
							cx="100"
							cy="64"
							r="10"
							fill="#03050a"
							stroke={accentColor}
							stroke-width="2.5"
						/>
						<circle cx="100" cy="64" r="4" fill={accentColor} />
					</g>

					<!-- Nodo 1: Navegador Svelte 5 -->
					<g bind:this={node0El} style="transform-origin: 86px 64px;">
						<rect
							x="16"
							y="24"
							width="140"
							height="80"
							rx="14"
							fill="#0a1122"
							stroke={activeStage === 0 ? '#338ef7' : 'rgba(255,255,255,0.16)'}
							stroke-width={activeStage === 0 ? '2' : '1.2'}
						/>
						<text
							x="86"
							y="56"
							text-anchor="middle"
							fill="#f8fafc"
							font-size="13"
							font-weight="600"
							font-family="var(--font-sans)"
						>
							1. Svelte 5
						</text>
						<text
							x="86"
							y="76"
							text-anchor="middle"
							fill="#22d3ee"
							font-size="10.5"
							font-family="var(--font-mono)"
						>
							&#123;...f.field()&#125;
						</text>
					</g>

					<!-- Nodo 2: Regla única svexValid() -->
					<g bind:this={node1El} style="transform-origin: 340px 64px;">
						<rect
							x="254"
							y="18"
							width="172"
							height="92"
							rx="16"
							fill="#0d162a"
							stroke={activeStage === 1 ? accentColor : 'rgba(51,142,247,0.45)'}
							stroke-width={activeStage === 1 ? '2.2' : '1.4'}
						/>
						<text
							x="340"
							y="50"
							text-anchor="middle"
							fill="#f8fafc"
							font-size="13"
							font-weight="700"
							font-family="var(--font-mono)"
						>
							2. svexValid()
						</text>
						<text
							x="340"
							y="70"
							text-anchor="middle"
							fill="#a1b0c8"
							font-size="10.2"
							font-family="var(--font-mono)"
						>
							{lib === 'valibot' ? 'Valibot v1' : 'Zod v4'} + Guard
						</text>
						<text
							x="340"
							y="89"
							text-anchor="middle"
							fill={accentColor}
							font-size="10"
							font-weight="600"
							font-family="var(--font-mono)"
						>
							{flowMode === 'valid' ? 'Datos + bytes ok' : 'Bloqueo + limpieza'}
						</text>
					</g>

					<!-- Nodo 3: Servidor Convex -->
					<g bind:this={node2El} style="transform-origin: 594px 64px;">
						<rect
							x="524"
							y="24"
							width="140"
							height="80"
							rx="14"
							fill="#0a1122"
							stroke={activeStage === 2 && flowMode === 'valid'
								? '#17c964'
								: 'rgba(255,255,255,0.16)'}
							stroke-width={activeStage === 2 && flowMode === 'valid' ? '2' : '1.2'}
						/>
						<text
							x="594"
							y="56"
							text-anchor="middle"
							fill="#f8fafc"
							font-size="13"
							font-weight="600"
							font-family="var(--font-sans)"
						>
							3. Convex
						</text>
						<text
							x="594"
							y="76"
							text-anchor="middle"
							fill={flowMode === 'valid' ? '#17c964' : '#6c7c96'}
							font-size="10.5"
							font-family="var(--font-mono)"
						>
							{flowMode === 'valid' ? 'ctx.db + _storage' : '0 escritura basura'}
						</text>
					</g>
				</svg>
			</div>

			<!-- Código animado sincronizado línea a línea con el paquete viajero -->
			<div class="relative bg-(--syn-bg) px-4 py-3 sm:px-6">
				<div class="relative">
					<!-- Banda iluminada que se desliza con spring de animejs v5 -->
					<div
						bind:this={codeHighlightEl}
						aria-hidden="true"
						class="pointer-events-none absolute top-0 right-0 left-0 h-11 rounded-xl border transition-colors {flowMode ===
						'valid'
							? 'border-(--hui-blue-border) bg-(--hui-blue-soft)/65'
							: 'border-(--hui-danger-border) bg-(--hui-danger-soft)/60'}"
					></div>

					<div class="relative z-10">
						{#each syncedCodeSteps as step, idx (step.label)}
							{@const tokens = tokenizeCode(step.code)[0] ?? []}
							<div
								class="flex h-11 items-center justify-between gap-4 px-3.5 transition-opacity {activeStage ===
								idx
									? 'opacity-100'
									: 'opacity-50'}"
							>
								<div class="flex min-w-0 items-center gap-3">
									<span
										class="shrink-0 font-mono text-[11px] font-semibold {activeStage === idx
											? flowMode === 'valid'
												? 'text-(--hui-cyan)'
												: 'text-(--hui-danger)'
											: 'text-(--hui-ink-muted)'}"
									>
										{step.label}
									</span>
									<code class="truncate font-mono text-xs">
										{#each tokens as tok, ti (ti)}<span class="tok-{tok.type}">
												{tok.value}
											</span>{/each}
									</code>
								</div>
								{#if activeStage === idx}
									<span
										class="hidden shrink-0 font-mono text-[10.5px] font-semibold sm:inline {flowMode ===
										'valid'
											? 'text-(--hui-emerald)'
											: 'text-(--hui-danger)'}"
									>
										ejecutando
									</span>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			</div>
		</div>
	</div>
</section>
