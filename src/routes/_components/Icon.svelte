<script lang="ts">
	import type { IconName } from './inspector.js';

	const {
		name,
		size = 16,
		class: className = ''
	}: {
		name: IconName;
		size?: number;
		class?: string;
	} = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.5"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	class="shrink-0 {className}"
>
	{#if name === 'form'}
		<rect x="3" y="4" width="18" height="16" rx="2" />
		<path d="M7 9h10M7 13h6M7 17h4" />
	{:else if name === 'sliders'}
		<path d="M4 7h16M4 17h16" />
		<circle cx="9" cy="7" r="2.5" fill="var(--bg-surface)" />
		<circle cx="15" cy="17" r="2.5" fill="var(--bg-surface)" />
	{:else if name === 'shield'}
		<path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
		<path d="M9.5 12.2l1.8 1.8 3.5-3.8" />
	{:else if name === 'layers'}
		<path d="M12 3l9 5-9 5-9-5 9-5z" />
		<path d="M3 13l9 5 9-5" />
		<path d="M3 17.5l9 4.5 9-4.5" />
	{:else if name === 'upload'}
		<path d="M12 16V5" />
		<path d="M7.5 9.5L12 5l4.5 4.5" />
		<path d="M4 17v2a1 1 0 001 1h14a1 1 0 001-1v-2" />
	{:else if name === 'trash'}
		<path d="M4 7h16" />
		<path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2" />
		<path d="M6 7l1 12a1 1 0 001 1h8a1 1 0 001-1l1-12" />
	{:else if name === 'check'}
		<path d="M5 12.5l4.5 4.5L19 7.5" />
	{:else if name === 'alert'}
		<circle cx="12" cy="12" r="9" />
		<path d="M12 8v5" />
		<path d="M12 16.2h.01" />
	{:else if name === 'x'}
		<path d="M17 7L7 17M7 7l10 10" />
	{:else if name === 'refresh'}
		<path d="M20 11a8 8 0 10-2.1 5.4" />
		<path d="M20 4v7h-7" />
	{:else if name === 'sun'}
		<circle cx="12" cy="12" r="4" />
		<path
			d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
		/>
	{:else if name === 'moon'}
		<path d="M20 14.5A8 8 0 119.5 4a6.5 6.5 0 0010.5 10.5z" />
	{:else if name === 'database'}
		<ellipse cx="12" cy="6" rx="8" ry="3" />
		<path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
		<path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
	{:else if name === 'play'}
		<polygon points="6,4 20,12 6,20" />
	{:else if name === 'file'}
		<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" />
		<path d="M14 3v5h5" />
	{:else if name === 'image'}
		<rect x="3" y="4" width="18" height="16" rx="2" />
		<circle cx="8.5" cy="9.5" r="1.5" />
		<path d="M21 15.5l-5-5-9 9" />
	{:else if name === 'edit'}
		<path d="M12 20h9" />
		<path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4 12.5-12.5z" />
	{:else if name === 'menu'}
		<path d="M4 7h16M4 12h16M4 17h16" />
	{:else if name === 'copy'}
		<rect x="9" y="9" width="11" height="11" rx="2" />
		<path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" />
	{:else if name === 'code'}
		<path d="M8 9l-4 3 4 3" />
		<path d="M16 9l4 3-4 3" />
		<path d="M14 5l-4 14" />
	{:else if name === 'clock'}
		<circle cx="12" cy="12" r="9" />
		<path d="M12 7v5l3 2" />
	{:else if name === 'book'}
		<path d="M4 5.5A2.5 2.5 0 016.5 3H20v18H6.5A2.5 2.5 0 014 18.5v-13z" />
		<path d="M4 18.5A2.5 2.5 0 016.5 16H20" />
	{:else if name === 'folder'}
		<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
	{:else if name === 'pause'}
		<rect x="6" y="5" width="4" height="14" rx="1" />
		<rect x="14" y="5" width="4" height="14" rx="1" />
	{:else if name === 'arrow-right'}
		<path d="M5 12h14" />
		<path d="M13 6l6 6-6 6" />
	{:else if name === 'chevron-left'}
		<path d="M15 6l-6 6 6 6" />
	{:else if name === 'chevron-right'}
		<path d="M9 6l6 6-6 6" />
	{:else if name === 'terminal'}
		<path d="M5 7l5 5-5 5" />
		<path d="M12 17h7" />
	{:else if name === 'cloud'}
		<path d="M7 18h10a4 4 0 00.9-7.9A5.5 5.5 0 007.2 8.5 3.5 3.5 0 007 18z" />
	{/if}
</svg>
