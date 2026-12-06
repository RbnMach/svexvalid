import { expect, test, type Page } from '@playwright/test';

const VALID_PNG = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82
]);

async function gotoHydrated(page: Page, path: string) {
	await page.goto(path);
	await page.locator('[data-hydrated="true"]').waitFor({ state: 'visible', timeout: 15_000 });
}

test.describe('svexvalid E2E dinámico y completo sobre Convex real', () => {
	test('Ruta 0 (/): Hero con flujo animado continuo, pasos al hacer scroll, ejemplos reales svexValid (5 modos incluido eager) y guard explicado', async ({
		page
	}) => {
		await gotoHydrated(page, '/');

		// 1. Hero limpio + selector Valibot <-> Zod v4 + toggle del flujo animado continuo
		await expect(page.getByTestId('landing-hero')).toBeVisible();
		await expect(page.getByTestId('install-cmd')).toContainText('npm install svexvalid valibot');
		await page.getByTestId('guide-lib-zod').click();
		await expect(page.getByTestId('install-cmd')).toContainText('npm install svexvalid zod');
		await page.getByTestId('guide-lib-valibot').click();

		await page.getByTestId('hero-flow-rejected').click();
		await expect(page.getByTestId('hero-flow-rejected')).toHaveAttribute('aria-selected', 'true');
		await page.getByTestId('hero-flow-valid').click();

		// 2. Paso 1: Ejemplo REAL con svexValid() (datos simples sin archivos)
		await page.getByTestId('step1-nombre').fill('ab');
		await page.getByTestId('step1-submit').click();
		await expect(page.getByTestId('step1-err-nombre')).toContainText('Mínimo 3 caracteres');
		await page.getByTestId('step1-nombre').fill('Teclado 75%');
		await page.getByTestId('step1-precio').fill('120');
		await page.getByTestId('step1-submit').click();
		await expect(page.getByTestId('step1-output')).toContainText('"nombre":"Teclado 75%"');

		// 3. Paso 2: Sin <form> con los 5 modos reales (probando el nuevo modo eager)
		await page.getByTestId('step2-mode-eager').click();
		await expect(page.getByTestId('step2-error')).toContainText('Mínimo 4 caracteres');
		await expect(page.getByTestId('step2-valid-pill')).toContainText('valid: false');
		await page.getByTestId('step2-input').fill('Monitor 4K');
		await expect(page.getByTestId('step2-valid-pill')).toContainText('valid: true');

		// 4. Paso 3: Explicación clara del guard de archivos (...svexTables en schema.ts)
		await page.getByTestId('step3-case-svg').click();
		await expect(page.getByTestId('step3-summary')).toContainText('0 basura');
		await page.getByTestId('step3-case-external').click();
		await expect(page.getByTestId('step3-summary')).toContainText('jamás pueden ser borrados');

		// 5. Paso 4: Pestañas avanzadas y redirección limpia de /guia -> /#pasos
		await page.getByTestId('step4-tab-for').click();
		await expect(page.getByTestId('step-advanced')).toContainText('.for(');
		await page.goto('/guia');
		await expect(page.getByTestId('landing-hero')).toBeVisible({ timeout: 10_000 });
	});

	test('Ruta 1 (/formulario): StateBar siempre visible, FlipCards 3D cliente/servidor, modos, subida PNG real, res.fail() persistente y borrado', async ({
		page
	}) => {
		const uniqueName = `E2E Teclado ${Date.now()}`;
		await gotoHydrated(page, '/formulario');

		await expect(page.getByTestId('convex-connection-badge')).toContainText('Convex');
		await expect(page.getByTestId('home-inspector-bar')).toBeVisible();
		await expect(page.getByTestId('productos-list')).toBeVisible({ timeout: 15_000 });

		// 0. Probar volteo 3D en tarjeta cliente (Svelte 5) y tarjeta servidor (Convex query + mutations)
		await page.getByTestId('home-client-flip-to-code').click();
		await expect(page.getByTestId('home-client-card')).toHaveAttribute('data-flipped', 'true');
		await expect(page.getByTestId('home-client-code-content')).toContainText('svexValid(');
		await page.getByTestId('home-client-flip-to-ui').click();
		await expect(page.getByTestId('home-client-card')).toHaveAttribute('data-flipped', 'false');

		await page.getByTestId('home-server-flip-to-code').click();
		await expect(page.getByTestId('home-server-card')).toHaveAttribute('data-flipped', 'true');
		await expect(page.getByTestId('home-server-code-content')).toContainText(
			'export const listar = query('
		);
		await expect(page.getByTestId('home-server-code-content')).toContainText('svexValid(');
		await page.getByTestId('home-server-flip-to-ui').click();
		await expect(page.getByTestId('home-server-card')).toHaveAttribute('data-flipped', 'false');

		// 1. Enviar vacío muestra resumen accesible de errores + aria-describedby + StateBar actualizado
		await page.getByTestId('btn-submit').click();
		await expect(page.getByTestId('home-error-summary')).toBeVisible();
		await expect(page.getByTestId('input-nombre')).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByTestId('input-nombre')).toHaveAttribute(
			'aria-describedby',
			'prod-nombre-err'
		);
		await page.getByTestId('btn-reset').click();
		await expect(page.getByTestId('home-error-summary')).toHaveCount(0);

		// 2. Cambiar dinámicamente a 'live' con debounce 150ms -> StateBar refleja valid=false, dirty=true y data
		await page.getByTestId('home-mode-live').click();
		await page.getByTestId('home-mode-debounce-150').click();
		await page.getByTestId('input-nombre').fill('ab');
		await expect(page.getByTestId('error-nombre')).toContainText('Mínimo 3 caracteres');
		await expect(page.getByTestId('home-inspector-valid')).toContainText('false');
		await expect(page.getByTestId('home-inspector-dirty')).toContainText('true');
		await expect(page.getByTestId('home-inspector-data')).toContainText('"nombre":"ab"');

		await page.getByTestId('input-nombre').fill(uniqueName);
		await expect(page.getByTestId('error-nombre')).toHaveCount(0);

		// 3. Cambiar a 'blur' y validar precio vacío al perder foco
		await page.getByTestId('home-mode-blur').click();
		await page.getByTestId('input-precio').focus();
		await page.getByTestId('input-precio').blur();
		await expect(page.getByTestId('error-precio')).toBeVisible();
		await page.getByTestId('input-precio').fill('89.5');
		await expect(page.getByTestId('error-precio')).toHaveCount(0);

		// 4. Adjuntar PNG válido -> preview inmediato -> guardar en Convex real
		await page.getByTestId('input-imagenes').setInputFiles({
			name: 'teclado.png',
			mimeType: 'image/png',
			buffer: VALID_PNG
		});
		await expect(page.getByTestId('home-file-item')).toHaveCount(1);

		await page.getByTestId('btn-submit').click();
		await expect(page.getByTestId('global-toast')).toContainText('Producto registrado', {
			timeout: 15_000
		});
		await expect(page.getByTestId('productos-list')).toContainText(uniqueName, {
			timeout: 15_000
		});

		// 5. Reenviar mismo nombre -> svexFail('nombre') persiste al hacer blur sin editar
		await page.getByTestId('input-nombre').fill(uniqueName);
		await page.getByTestId('input-precio').fill('89.5');
		await page.getByTestId('btn-submit').click();
		await expect(page.getByTestId('error-nombre')).toContainText(
			'Ya existe un producto con ese nombre',
			{ timeout: 15_000 }
		);
		await page.getByTestId('input-nombre').blur();
		await expect(page.getByTestId('error-nombre')).toContainText(
			'Ya existe un producto con ese nombre'
		);

		// 6. Verificar cambio de tema oscuro obsidiana <-> claro titanio
		await page.getByTestId('btn-toggle-theme').click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await page.getByTestId('btn-toggle-theme').click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

		// 7. Eliminar producto de prueba (limpia DB + _storage)
		await page.getByTestId(`del-prod-${uniqueName}`).click();
		await expect(page.getByTestId('productos-list')).not.toContainText(uniqueName, {
			timeout: 15_000
		});
	});

	test('Ruta 2 (/sin-form): 0 etiquetas <form>, 3 pestañas ordenadas (notas, medios instantáneos y Zod v4 puro) + FlipCards', async ({
		page
	}) => {
		const uniqueNota = `Nota SinForm ${Date.now()}`;
		await gotoHydrated(page, '/sin-form');

		// 1. Verificar 0 etiquetas <form> + tabla de notas visible lado a lado + FlipCards
		await expect(page.getByTestId('form-count-badge')).toContainText('0');
		await expect(page.locator('form')).toHaveCount(0);
		await expect(page.getByTestId('notas-list')).toBeVisible({ timeout: 15_000 });

		await page.getByTestId('sf-notas-server-flip-to-code').click();
		await expect(page.getByTestId('sf-notas-server-code-content')).toContainText('test_notas');
		await page.getByTestId('sf-notas-server-flip-to-ui').click();

		// 2. Tab 1: modo 'submit' + validación parcial validate(['titulo']) + validate()
		await page.getByTestId('sf-mode-submit').click();
		await page.getByTestId('sf-titulo').fill('a');
		await page.getByTestId('sf-titulo').blur();
		await page.waitForTimeout(150);
		await expect(page.getByTestId('sf-error-titulo')).toHaveCount(0);

		await page.getByTestId('sf-validate-titulo').click();
		await expect(page.getByTestId('sf-error-titulo')).toContainText('Mínimo 3 caracteres');

		await page.getByTestId('sf-validate').click();
		await expect(page.getByTestId('sf-inspector-submitted')).toContainText('true');

		await page.getByTestId('sf-titulo').fill('abcd');
		await expect(page.getByTestId('sf-error-titulo')).toHaveCount(0);

		// 3. Modo 'blur' tras reset
		await page.getByTestId('sf-reset').click();
		await page.getByTestId('sf-mode-blur').click();
		await page.getByTestId('sf-titulo').fill('x');
		await page.waitForTimeout(150);
		await expect(page.getByTestId('sf-error-titulo')).toHaveCount(0);
		await page.getByTestId('sf-titulo').blur();
		await expect(page.getByTestId('sf-error-titulo')).toContainText('Mínimo 3 caracteres');

		// 4. Modo 'live' con debounce 0ms + adjunto PNG + guardar en Convex (test_notas) SIN <form>
		await page.getByTestId('sf-reset').click();
		await page.getByTestId('sf-mode-live').click();
		await page.getByTestId('sf-mode-debounce-0').click();
		await page.getByTestId('sf-titulo').fill('xy');
		await expect(page.getByTestId('sf-error-titulo')).toContainText('Mínimo 3 caracteres');

		await page.getByTestId('sf-titulo').fill(uniqueNota);
		await page.getByTestId('sf-categoria').selectOption('bug');
		await page.getByTestId('sf-files').setInputFiles({
			name: 'nota-adjunto.png',
			mimeType: 'image/png',
			buffer: VALID_PNG
		});
		await expect(page.getByTestId('sf-file-item')).toHaveCount(1);
		await page.getByTestId('sf-submit').click();
		await expect(page.getByTestId('notas-list')).toContainText(uniqueNota, { timeout: 15_000 });

		// Eliminar nota creada para dejar la DB limpia
		await page.getByTestId(`del-nota-${uniqueNota}`).click();
		await expect(page.getByTestId('notas-list')).not.toContainText(uniqueNota, {
			timeout: 15_000
		});

		// 5. Tab 2: Subida instantánea (test_medios) sin botón ni <form>
		await page.getByTestId('tab-sf-instant').click();
		await expect(page.locator('form')).toHaveCount(0);

		await page.getByTestId('instant-file-input').setInputFiles({
			name: 'invalido.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('no es imagen')
		});
		await expect(page.getByTestId('instant-error')).toContainText('Solo JPG, PNG o WebP');

		await page.getByTestId('instant-file-input').setInputFiles({
			name: 'rapida-e2e.png',
			mimeType: 'image/png',
			buffer: VALID_PNG
		});
		await expect(page.getByTestId('instant-success')).toContainText('guardada en Convex Storage', {
			timeout: 15_000
		});
		await expect(page.getByTestId('medios-list')).toContainText('rapida-e2e.png', {
			timeout: 15_000
		});

		// Limpiar medio creado desde su propia tabla
		const medioRow = page.getByTestId('medio-row').filter({ hasText: 'rapida-e2e.png' }).first();
		await medioRow.getByRole('button', { name: 'Eliminar' }).click();
		await expect(medioRow).toHaveCount(0, { timeout: 15_000 });

		// 6. Tab 3: Validación pura en cliente con Zod v4 sin Convex ni <form>
		await page.getByTestId('tab-sf-zod').click();
		await expect(page.locator('form')).toHaveCount(0);

		await page.getByTestId('pure-mode-debounce-0').click();
		await page.getByTestId('pure-busqueda').fill('ab');
		await expect(page.getByTestId('pure-err-busqueda')).toContainText('al menos 3');
		await page.getByTestId('pure-busqueda').fill('monitor');
		await expect(page.getByTestId('pure-err-busqueda')).toHaveCount(0);
		await page.getByTestId('pure-precio').fill('15');
		await page.getByTestId('pure-prioridad').selectOption('alta');
		await page.getByTestId('pure-submit').click();
		await expect(page.getByTestId('pure-result')).toContainText('"busqueda":"monitor"');
		await expect(page.getByTestId('pure-result')).toContainText('"prioridad":"alta"');
	});

	test('Ruta 3 (/archivos): 3 pestañas (maxTotalBytes + abortUpload, keepExisting + svexCleanupFiles, 6 checks seguridad) + FlipCards', async ({
		page
	}) => {
		test.setTimeout(60_000);
		const lifecycleName = `E2E CicloArchivos ${Date.now()}`;
		await gotoHydrated(page, '/archivos');

		// 0. FlipCard servidor en Tab 1 muestra uploads.ts
		await page.getByTestId('arch-budget-server-flip-to-code').click();
		await expect(page.getByTestId('arch-budget-server-code-content')).toContainText(
			'svexPurgeOrphanUploads'
		);
		await page.getByTestId('arch-budget-server-flip-to-ui').click();

		// 1. Validar presupuesto maxTotalBytes (> 2 MB rechazado en cliente)
		const bigPng = Buffer.concat([VALID_PNG, Buffer.alloc(2 * 1024 * 1024 + 50_000, 0)]);
		await page.getByTestId('arch-files').setInputFiles({
			name: 'pesada.png',
			mimeType: 'image/png',
			buffer: bigPng
		});
		await expect(page.getByTestId('arch-error-files-budget')).toContainText('presupuesto de 2 MB');
		await page.getByTestId('arch-remove-file').first().click();
		await expect(page.getByTestId('arch-error-files-budget')).toHaveCount(0);

		// 2. Probar cancelación de subida en vuelo (abortUpload) en modo red lenta
		await page.getByTestId('toggle-slow-upload').check();
		await page.getByTestId('arch-nombre').fill('Producto Cancelado');
		await page.getByTestId('arch-precio').fill('19.99');
		await page.getByTestId('arch-files').setInputFiles({
			name: 'lenta.png',
			mimeType: 'image/png',
			buffer: VALID_PNG
		});
		await expect(page.getByTestId('arch-file-item')).toHaveCount(1);
		await page.getByTestId('arch-submit').click();
		await expect(page.getByTestId('arch-files-progress')).toBeVisible({ timeout: 5_000 });
		await page.getByTestId('arch-files-abort').click();
		await expect(page.getByTestId('arch-cancel-note')).toContainText('cancelada limpiamente', {
			timeout: 5_000
		});

		// 3. Crear producto real con 2 imágenes -> Tab 2 editar con keepExisting + svexCleanupFiles
		await page.getByTestId('toggle-slow-upload').uncheck();
		await page.getByTestId('arch-nombre').fill(lifecycleName);
		await page.getByTestId('arch-precio').fill('75.00');
		await page.getByTestId('arch-files').setInputFiles([
			{ name: 'img-a.png', mimeType: 'image/png', buffer: VALID_PNG },
			{ name: 'img-b.png', mimeType: 'image/png', buffer: VALID_PNG }
		]);
		await expect(page.getByTestId('arch-file-item')).toHaveCount(2);
		await page.getByTestId('arch-submit').click();
		await expect(page.getByTestId('global-toast')).toContainText('Producto registrado', {
			timeout: 15_000
		});

		// Cambiar a Tab 2: Editar archivos (keepExisting)
		await page.getByTestId('tab-arch-edit').click();
		const editSelect = page.getByTestId('edit-prod-select');
		await expect(editSelect).toContainText(lifecycleName, { timeout: 15_000 });
		const targetValue = await editSelect
			.locator('option', { hasText: lifecycleName })
			.getAttribute('value');
		expect(targetValue).toBeTruthy();
		if (targetValue) {
			await editSelect.selectOption(targetValue);
		}

		await expect(page.getByTestId('edit-arch-file-item')).toHaveCount(2);

		await page.getByTestId('edit-arch-files').setInputFiles({
			name: 'img-c.png',
			mimeType: 'image/png',
			buffer: VALID_PNG
		});
		await expect(page.getByTestId('edit-arch-file-item')).toHaveCount(3);

		await page.getByTestId('edit-arch-remove-file').first().click();
		await expect(page.getByTestId('edit-arch-file-item')).toHaveCount(2);

		await page.getByTestId('edit-arch-submit').click();
		await expect(page.getByTestId('edit-cleanup-result')).toContainText(
			'svexCleanupFiles eliminó 1 archivo(s) de _storage (existeEnStorage = false)',
			{ timeout: 15_000 }
		);

		// 4. Cambiar a Tab 3: Auditoría de seguridad (6 checks reales + FlipCard Convex)
		await page.getByTestId('tab-arch-security').click();
		await page.getByTestId('arch-sec-server-flip-to-code').click();
		await expect(page.getByTestId('arch-sec-server-code-content')).toContainText('svexValid(');
		await page.getByTestId('arch-sec-server-flip-to-ui').click();

		await page.getByTestId('btn-run-all-attacks').click();
		const attackKeys = [
			'mime-spoof',
			'empty-file',
			'zod-max2',
			'sha256-tamper',
			'idor-owner',
			'http-headers'
		] as const;
		for (const key of attackKeys) {
			await expect(page.getByTestId(`attack-status-${key}`)).toHaveText('Seguro', {
				timeout: 30_000
			});
		}

		// Limpiar producto del ciclo de vida desde '/formulario'
		await gotoHydrated(page, '/formulario');
		await expect(page.getByTestId('productos-list')).toContainText(lifecycleName, {
			timeout: 15_000
		});
		await page.getByTestId(`del-prod-${lifecycleName}`).click();
		await expect(page.getByTestId('productos-list')).not.toContainText(lifecycleName, {
			timeout: 15_000
		});
	});

	test('Ruta 4 (/lista-for): 4 pestañas ordenadas (tiempo real multi-pestaña, .for() aislado, tareas Zod y perfil anidado async)', async ({
		browser
	}) => {
		const ctx1 = await browser.newContext();
		const ctx2 = await browser.newContext();
		const page1 = await ctx1.newPage();
		const page2 = await ctx2.newPage();

		const uniqueTask = `Tarea E2E ${Date.now()}`;
		const uniqueSlug = `e2e-user-${Date.now()}`;

		try {
			await gotoHydrated(page1, '/lista-for');
			await gotoHydrated(page2, '/lista-for');

			await expect(page1.getByTestId('rt-nombre')).toBeVisible({ timeout: 15_000 });
			await expect(page2.getByTestId('rt-nombre')).toBeVisible({ timeout: 15_000 });

			// 0. FlipCard cliente en Tab 1 muestra hasServerUpdate
			await page1.getByTestId('lf-rt-client-flip-to-code').click();
			await expect(page1.getByTestId('lf-rt-client-code-content')).toContainText('hasServerUpdate');
			await page1.getByTestId('lf-rt-client-flip-to-ui').click();

			// 1. Tab 1: Multi-pestaña cuando !dirty -> sincroniza sola
			const initialPrice = Number(await page1.getByTestId('rt-precio').inputValue());
			await page2.getByTestId('btn-simulate-external').click();
			const expectedAfterFirst = (initialPrice + 1).toFixed(2);
			await expect
				.poll(async () => Number(await page1.getByTestId('rt-precio').inputValue()).toFixed(2), {
					timeout: 15_000
				})
				.toBe(expectedAfterFirst);

			// 2. Tab 1 dirty -> Tab 2 cambia -> Tab 1 protege borrador y enciende hasServerUpdate
			await page1.getByTestId('rt-nombre').fill('Borrador local sin guardar');
			await expect(page1.getByTestId('rt-dirty-pill')).toContainText('dirty: true');

			await page2.getByTestId('btn-simulate-external').click();
			await expect(page1.getByTestId('server-update-banner')).toBeVisible({ timeout: 15_000 });
			await expect(page1.getByTestId('rt-nombre')).toHaveValue('Borrador local sin guardar');

			await page1.getByTestId('btn-sync-server').click();
			await expect(page1.getByTestId('server-update-banner')).toHaveCount(0);
			await expect(page1.getByTestId('rt-dirty-pill')).toContainText('dirty: false');

			// 3. Tab 2: Aislamiento de errores en `.for(id)` sobre Productos
			await page1.getByTestId('tab-lf-for').click();
			const rows = page1.getByTestId('for-prod-row');
			await expect(rows.first()).toBeVisible({ timeout: 15_000 });
			expect(await rows.count()).toBeGreaterThanOrEqual(2);

			await rows.nth(0).getByTestId('for-prod-nombre').fill('x');
			await rows.nth(0).getByTestId('for-prod-save').click();
			await expect(rows.nth(0).getByTestId('for-prod-error')).toContainText('Mínimo 3 caracteres');
			await expect(rows.nth(1).getByTestId('for-prod-error')).toHaveCount(0);

			// 4. Tab 3: Tareas con Zod v4: crear, toggle (aria-pressed="true") y eliminar
			await page1.getByTestId('tab-lf-tareas').click();
			await page1.getByTestId('tarea-new-texto').fill(uniqueTask);
			await page1.getByTestId('tarea-new-prioridad').selectOption('alta');
			await page1.getByTestId('tarea-new-submit').click();

			const createdTaskRow = page1.locator(
				`[data-testid="tarea-row"][data-tarea-texto="${uniqueTask}"]`
			);
			await expect(createdTaskRow).toBeVisible({ timeout: 15_000 });
			await createdTaskRow.getByTestId('tarea-toggle').click();
			await expect(createdTaskRow.getByTestId('tarea-toggle')).toHaveAttribute(
				'aria-pressed',
				'true',
				{ timeout: 15_000 }
			);
			await createdTaskRow.getByTestId('tarea-delete').click();
			await expect(createdTaskRow).toHaveCount(0, { timeout: 15_000 });

			// 5. Tab 4: Perfil complejo anidado + validador async `slug` + avatar PNG
			await page1.getByTestId('tab-lf-perfil').click();
			await page1.getByTestId('perfil-slug').fill('ana-dev');
			await expect(page1.getByTestId('perfil-err-slug')).toContainText('ya está en uso', {
				timeout: 15_000
			});

			await page1.getByTestId('perfil-slug').fill(uniqueSlug);
			await expect(page1.getByTestId('slug-available')).toBeVisible({ timeout: 15_000 });
			await page1.getByTestId('perfil-nombre').fill('Laura E2E');
			await page1.getByTestId('perfil-edad').fill('28');
			await page1.getByTestId('perfil-calle').fill('Calle Real 123');
			await page1.getByTestId('perfil-ciudad').fill('Lima');
			await page1.getByTestId('perfil-avatar').setInputFiles({
				name: 'avatar.png',
				mimeType: 'image/png',
				buffer: VALID_PNG
			});
			await expect(page1.getByTestId('perfil-avatar-list')).toBeVisible();
			await page1.getByTestId('perfil-submit').click();
			await expect(page1.getByTestId('perfiles-list')).toContainText(uniqueSlug, {
				timeout: 15_000
			});

			await page1.getByTestId(`del-perfil-${uniqueSlug}`).click();
			await expect(page1.getByTestId('perfiles-list')).not.toContainText(uniqueSlug, {
				timeout: 15_000
			});
		} finally {
			await ctx1.close();
			await ctx2.close();
		}
	});
});
