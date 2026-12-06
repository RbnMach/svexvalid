<script lang="ts">
	const uid = $props.id();

	const {
		size = 32,
		variant = 'icon',
		showWordmark = false,
		class: className = ''
	}: {
		size?: number;
		variant?: 'icon' | 'mark' | 'mono';
		showWordmark?: boolean;
		class?: string;
	} = $props();
</script>

<span class="inline-flex items-center gap-2.5 select-none {className}">
	{#if variant === 'icon'}
		<svg
			width={size}
			height={size}
			viewBox="0 0 64 64"
			fill="none"
			aria-hidden="true"
			class="shrink-0"
		>
			<defs>
				<linearGradient id="{uid}-bg" x1="6" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
					<stop offset="0%" stop-color="#111A30" />
					<stop offset="100%" stop-color="#04060B" />
				</linearGradient>
				<linearGradient
					id="{uid}-shield"
					x1="12"
					y1="10"
					x2="52"
					y2="54"
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color="#38BDF8" />
					<stop offset="52%" stop-color="#006FEE" />
					<stop offset="100%" stop-color="#17C964" />
				</linearGradient>
				<linearGradient
					id="{uid}-check"
					x1="28"
					y1="44"
					x2="52"
					y2="16"
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color="#06B6D4" />
					<stop offset="100%" stop-color="#4ADE80" />
				</linearGradient>
			</defs>
			<rect
				x="2"
				y="2"
				width="60"
				height="60"
				rx="15"
				fill="url(#{uid}-bg)"
				stroke="#38BDF8"
				stroke-opacity="0.32"
				stroke-width="1.5"
			/>
			<path
				d="M32 10.5L14 17.5V31C14 42.4 21.6 51.2 32 54.8C42.4 51.2 50 42.4 50 31V27"
				stroke="url(#{uid}-shield)"
				stroke-width="4.2"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<path d="M22.5 29.5L30.5 39.5" stroke="#60A5FA" stroke-width="5.2" stroke-linecap="round" />
			<path
				d="M30.5 39.5L49 17"
				stroke="url(#{uid}-check)"
				stroke-width="5.4"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<circle cx="30.5" cy="39.5" r="2.2" fill="#E0F2FE" />
		</svg>
	{:else if variant === 'mark'}
		<svg
			width={size}
			height={size}
			viewBox="0 0 64 64"
			fill="none"
			aria-hidden="true"
			class="shrink-0"
		>
			<defs>
				<linearGradient
					id="{uid}-mshield"
					x1="10"
					y1="8"
					x2="54"
					y2="56"
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color="#38BDF8" />
					<stop offset="50%" stop-color="#006FEE" />
					<stop offset="100%" stop-color="#17C964" />
				</linearGradient>
				<linearGradient
					id="{uid}-mright"
					x1="28"
					y1="44"
					x2="52"
					y2="14"
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color="#06B6D4" />
					<stop offset="100%" stop-color="#4ADE80" />
				</linearGradient>
			</defs>
			<path
				d="M32 6L10 14.5V30.5C10 44.2 19.2 54.6 32 59C44.8 54.6 54 44.2 54 30.5V25.5"
				stroke="url(#{uid}-mshield)"
				stroke-width="4.5"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<path d="M21 29L30.5 41" stroke="#60A5FA" stroke-width="5.6" stroke-linecap="round" />
			<path
				d="M30.5 41L52.5 14"
				stroke="url(#{uid}-mright)"
				stroke-width="5.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<circle cx="30.5" cy="40.5" r="2.2" fill="#E0F2FE" />
		</svg>
	{:else}
		<svg
			width={size}
			height={size}
			viewBox="0 0 64 64"
			fill="none"
			aria-hidden="true"
			class="shrink-0"
		>
			<path
				d="M32 6L10 14.5V30.5C10 44.2 19.2 54.6 32 59C44.8 54.6 54 44.2 54 30.5V25.5"
				stroke="currentColor"
				stroke-width="4.5"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
			<path
				d="M21 29L30.5 41L52.5 14"
				stroke="currentColor"
				stroke-width="5.6"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	{/if}

	{#if showWordmark}
		<span class="font-display text-[16px] font-semibold tracking-tight">svexvalid</span>
	{/if}
</span>
