<script lang="ts">
	import './layout.css';
	import { onMount, untrack, type Snippet } from 'svelte';
	import { setupConvex } from 'convex-svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { configureSvexValid, type SvexClientMessage } from '#lib';
	import { api } from '../convex/_generated/api.js';
	import Icon from './_components/Icon.svelte';
	import SeedButton from './_components/SeedButton.svelte';
	import SvexLogo from './_components/SvexLogo.svelte';
	import type { IconName } from './_components/inspector.js';

	const {
		data,
		children
	}: {
		data: { convexUrl: string };
		children: Snippet;
	} = $props();

	const convexUrl = untrack(() => data.convexUrl);
	if (convexUrl) {
		setupConvex(convexUrl);
	}

	let toast = $state<SvexClientMessage | null>(null);
	let hydrated = $state(false);
	let theme = $state<'light' | 'dark'>('dark');
	let mobileMenuOpen = $state(false);

	onMount(() => {
		hydrated = true;
		const saved = localStorage.getItem('svexvalid-theme');
		if (saved === 'dark' || saved === 'light') {
			theme = saved;
		}
		document.documentElement.dataset.theme = theme;
	});

	function toggleTheme() {
		theme = theme === 'light' ? 'dark' : 'light';
		document.documentElement.dataset.theme = theme;
		try {
			localStorage.setItem('svexvalid-theme', theme);
		} catch {
			// Ignorar si almacenamiento local no está disponible
		}
	}

	// Configuración global única para toda la app: subida, registro en svex_upload_guard y toasts
	configureSvexValid({
		upload: api.svex_upload_guard.generarUrlSubida,
		registerUpload: api.svex_upload_guard.registrarSubida,
		sendUploadFilename: true,
		onMessage(msg) {
			toast = msg;
		}
	});

	const convexHost = $derived.by(() => {
		if (!data.convexUrl) return 'sin conexión';
		try {
			return new URL(data.convexUrl).host;
		} catch {
			return data.convexUrl;
		}
	});

	type NavRoute = '/' | '/formulario' | '/sin-form' | '/archivos' | '/lista-for';
	type NavItem = { route: NavRoute; label: string; icon: IconName };

	const testNavItems: ReadonlyArray<NavItem> = [
		{ route: '/formulario', label: 'Formulario y modos', icon: 'form' },
		{ route: '/sin-form', label: 'Controles sin <form>', icon: 'sliders' },
		{ route: '/archivos', label: 'Archivos y seguridad', icon: 'shield' },
		{ route: '/lista-for', label: 'Listas .for() y tiempo real', icon: 'layers' }
	];

	const isLandingRoute = $derived(page.url.pathname === resolve('/'));
</script>

{#if isLandingRoute}
	<!-- Landing page (/): Header minimalista y limpio sin pestañas innecesarias -->
	<div class="hui-surface flex min-h-screen flex-col" data-hydrated={hydrated ? 'true' : undefined}>
		<header
			class="sticky top-0 z-40 border-b border-(--hui-border) bg-(--hui-bg)/85 backdrop-blur-xl"
		>
			<div class="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
				<a href={resolve('/')} class="flex items-center gap-2.5 text-(--hui-ink)">
					<SvexLogo size={28} variant="icon" showWordmark={true} />
					<span
						class="hidden rounded-full border border-(--hui-border-strong) bg-white/5 px-2 py-0.5 font-mono text-[10.5px] text-(--hui-ink-secondary) sm:inline-block"
					>
						v0.1.0
					</span>
				</a>

				<nav
					aria-label="Navegación de la página"
					class="flex shrink-0 items-center gap-1.5 sm:gap-2"
				>
					<a
						href="#flujo"
						class="rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap text-(--hui-ink-secondary) transition-colors hover:bg-white/6 hover:text-(--hui-ink) sm:text-[13px]"
					>
						<span class="hidden sm:inline">Cómo funciona</span>
						<span class="sm:hidden">Flujo</span>
					</a>
					<a
						href="#pasos"
						class="rounded-full bg-white/8 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-(--hui-ink) transition-colors hover:bg-white/14 sm:text-[13px]"
					>
						<span class="hidden sm:inline">Guía paso a paso</span>
						<span class="sm:hidden">Paso a paso</span>
					</a>
				</nav>
			</div>
		</header>

		<main class="w-full flex-1">
			{#if toast}
				<div class="mx-auto max-w-5xl px-4 pt-4 sm:px-6">
					<div
						role="status"
						data-testid="global-toast"
						class="flex items-center justify-between gap-4 rounded-xl border px-4 py-2.5 text-[13px] {toast.type ===
						'error'
							? 'border-(--hui-danger-border) bg-(--hui-danger-soft) text-(--hui-danger)'
							: toast.type === 'info'
								? 'border-(--hui-blue-border) bg-(--hui-blue-soft) text-(--hui-blue-bright)'
								: 'border-(--hui-emerald-border) bg-(--hui-emerald-soft) text-(--hui-emerald)'}"
					>
						<div class="flex items-center gap-2">
							<Icon name={toast.type === 'error' ? 'alert' : 'check'} size={15} />
							<span class="font-medium">{toast.text}</span>
						</div>
						<button
							type="button"
							aria-label="Cerrar notificación"
							onclick={() => (toast = null)}
							class="cursor-pointer opacity-70 hover:opacity-100"
						>
							<Icon name="x" size={14} />
						</button>
					</div>
				</div>
			{/if}

			{@render children()}
		</main>
	</div>
{:else}
	<!-- Rutas de pruebas completas conectadas a Convex (/formulario, /sin-form, /archivos, /lista-for) -->
	<div
		class="flex min-h-screen bg-(--bg-app) text-(--ink-primary)"
		data-hydrated={hydrated ? 'true' : undefined}
	>
		<aside
			class="sticky top-0 hidden h-screen w-58 shrink-0 flex-col justify-between border-r border-(--line) bg-(--bg-sidebar) lg:flex"
		>
			<div>
				<div class="flex h-14 items-center justify-between border-b border-(--line) px-4">
					<a href={resolve('/')} class="flex items-center text-(--ink-primary)">
						<SvexLogo size={26} variant="icon" showWordmark={true} />
					</a>
					<span class="font-mono text-[11px] text-(--ink-muted)">v0.1.0</span>
				</div>

				<nav aria-label="Navegación principal" class="space-y-5 px-3 py-4">
					<div>
						<ul class="space-y-1">
							<li>
								<a
									href={resolve('/')}
									class="flex h-9 items-center gap-2.5 rounded-lg border border-transparent px-2.5 text-[13px] text-(--ink-secondary) transition-colors hover:bg-(--bg-hover) hover:text-(--ink-primary)"
								>
									<Icon name="book" size={16} class="text-(--ink-muted)" />
									<span class="truncate">Inicio y guía</span>
								</a>
							</li>
						</ul>
					</div>

					<div>
						<p class="mb-2 px-2.5 text-xs font-medium text-(--ink-muted)">Demos en Convex real</p>
						<ul class="space-y-1">
							{#each testNavItems as item (item.route)}
								{@const href = resolve(item.route)}
								{@const active = page.url.pathname === href}
								<li>
									<a
										{href}
										aria-current={active ? 'page' : undefined}
										class="flex h-9 items-center gap-2.5 rounded-lg border px-2.5 text-[13px] transition-colors {active
											? 'border-(--accent-border) bg-(--bg-surface) font-medium text-(--ink-primary)'
											: 'border-transparent text-(--ink-secondary) hover:bg-(--bg-hover) hover:text-(--ink-primary)'}"
									>
										<Icon
											name={item.icon}
											size={16}
											class={active ? 'text-(--accent)' : 'text-(--ink-muted)'}
										/>
										<span class="truncate">{item.label}</span>
									</a>
								</li>
							{/each}
						</ul>
					</div>
				</nav>
			</div>

			<div class="space-y-2.5 border-t border-(--line) p-3">
				<div
					data-testid="convex-connection-badge"
					class="flex items-center gap-2 rounded-lg border border-(--line) bg-(--bg-surface) px-2.5 py-2 text-xs"
				>
					<span
						class="h-2 w-2 shrink-0 rounded-full {data.convexUrl
							? 'bg-(--ok-ink)'
							: 'bg-(--warn-ink)'}"
					></span>
					<div class="min-w-0">
						<div class="font-medium text-(--ink-primary)">Convex</div>
						<div class="truncate font-mono text-[11px] text-(--ink-muted)">{convexHost}</div>
					</div>
				</div>

				{#if data.convexUrl}
					<SeedButton />
				{/if}

				<button
					type="button"
					data-testid="btn-toggle-theme"
					onclick={toggleTheme}
					class="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-(--ink-secondary) transition-colors hover:bg-(--bg-hover) hover:text-(--ink-primary)"
				>
					<Icon name={theme === 'light' ? 'moon' : 'sun'} size={14} class="text-(--ink-muted)" />
					<span class="truncate">
						{theme === 'light' ? 'Tema oscuro obsidiana' : 'Tema claro titanio'}
					</span>
				</button>
			</div>
		</aside>

		<div class="flex min-w-0 flex-1 flex-col">
			<header
				class="flex h-14 items-center justify-between border-b border-(--line) bg-(--bg-surface) px-4 lg:hidden"
			>
				<div class="flex items-center gap-2.5">
					<button
						type="button"
						aria-label="Abrir navegación"
						aria-expanded={mobileMenuOpen}
						onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
						class="wb-btn wb-btn-ghost wb-btn-sm px-2"
					>
						<Icon name={mobileMenuOpen ? 'x' : 'menu'} size={18} />
					</button>
					<SvexLogo size={24} variant="icon" showWordmark={true} />
				</div>
				<button
					type="button"
					aria-label="Cambiar tema"
					onclick={toggleTheme}
					class="wb-btn wb-btn-ghost wb-btn-sm px-2"
				>
					<Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />
				</button>
			</header>

			{#if mobileMenuOpen}
				<nav
					aria-label="Navegación móvil"
					class="border-b border-(--line) bg-(--bg-sidebar) p-3 lg:hidden"
				>
					<ul class="space-y-1">
						<li>
							<a
								href={resolve('/')}
								onclick={() => (mobileMenuOpen = false)}
								class="flex h-9 items-center gap-2.5 rounded-lg border border-transparent px-2.5 text-[13px] text-(--ink-secondary)"
							>
								<Icon name="book" size={16} />
								<span>Inicio y guía</span>
							</a>
						</li>
						{#each testNavItems as item (item.route)}
							{@const href = resolve(item.route)}
							{@const active = page.url.pathname === href}
							<li>
								<a
									{href}
									onclick={() => (mobileMenuOpen = false)}
									class="flex h-9 items-center gap-2.5 rounded-lg border px-2.5 text-[13px] {active
										? 'border-(--accent-border) bg-(--bg-surface) font-medium text-(--ink-primary)'
										: 'border-transparent text-(--ink-secondary)'}"
								>
									<Icon name={item.icon} size={16} />
									<span>{item.label}</span>
								</a>
							</li>
						{/each}
					</ul>
					{#if data.convexUrl}
						<div class="mt-3 border-t border-(--line) pt-3">
							<SeedButton />
						</div>
					{/if}
				</nav>
			{/if}

			<main class="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6 sm:py-6">
				{#if toast}
					<div
						role="status"
						data-testid="global-toast"
						class="mb-5 flex items-center justify-between gap-4 rounded-lg border px-4 py-2.5 text-[13px] {toast.type ===
						'error'
							? 'border-(--err-border) bg-(--err-bg) text-(--err-ink)'
							: toast.type === 'info'
								? 'border-(--accent-border) bg-(--accent-soft) text-(--accent)'
								: 'border-(--ok-border) bg-(--ok-bg) text-(--ok-ink)'}"
					>
						<div class="flex items-center gap-2">
							<Icon name={toast.type === 'error' ? 'alert' : 'check'} size={15} />
							<span class="font-medium">{toast.text}</span>
						</div>
						<button
							type="button"
							aria-label="Cerrar notificación"
							onclick={() => (toast = null)}
							class="cursor-pointer opacity-70 hover:opacity-100"
						>
							<Icon name="x" size={14} />
						</button>
					</div>
				{/if}

				{#if data.convexUrl}
					{@render children()}
				{:else}
					<div class="wb-panel border-(--warn-border) bg-(--warn-bg) p-6 text-sm text-(--warn-ink)">
						Configura <code>PUBLIC_CONVEX_URL</code> en <code>.env.local</code> para conectar el demo
						con tu despliegue de Convex.
					</div>
				{/if}
			</main>
		</div>
	</div>
{/if}
