import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-auto';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// adapter-auto only supports some environments, see https://svelte.dev/docs/kit/adapter-auto for a list.
			// If your environment is not supported, or you settled on a specific environment, switch out the adapter.
			// See https://svelte.dev/docs/kit/adapters for more information about adapters.
			adapter: adapter()
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				cacheDir: 'node_modules/.vite/vitest-client',
				optimizeDeps: {
					include: ['valibot', 'zod', 'vitest-browser-svelte']
				},
				test: {
					name: 'client',
					fileParallelism: false,
					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: [
						'src/**/*.svelte.{test,spec}.{js,ts}',
						'tests/unit/**/*.svelte.{test,spec}.{js,ts}'
					],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',
				cacheDir: 'node_modules/.vite/vitest-server',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}', 'tests/unit/**/*.{test,spec}.{js,ts}'],
					exclude: [
						'src/**/*.svelte.{test,spec}.{js,ts}',
						'tests/unit/**/*.svelte.{test,spec}.{js,ts}'
					]
				}
			},

			{
				extends: './vite.config.ts',
				cacheDir: 'node_modules/.vite/vitest-types',
				test: {
					name: 'types',
					environment: 'node',
					include: [],
					typecheck: {
						enabled: true,
						only: true,
						include: ['src/**/*.test-d.ts', 'tests/unit/**/*.test-d.ts'],
						tsconfig: './tsconfig.json'
					}
				}
			},

			{
				extends: './vite.config.ts',
				cacheDir: 'node_modules/.vite/vitest-live',
				test: {
					name: 'live',
					environment: 'node',
					testTimeout: 30_000,
					include: ['tests/integration/**/*.spec.ts']
				}
			}
		]
	}
});
