import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import StandaloneModesHarness from './StandaloneModesHarness.svelte';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
	el.focus();
	el.value = value;
	el.dispatchEvent(new Event('input', { bubbles: true }));
}

function setFileInput(el: HTMLInputElement, files: File[]) {
	const dt = new DataTransfer();
	for (const f of files) dt.items.add(f);
	el.files = dt.files;
	el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('validación completa (live, auto, blur, submit) FUERA de <form>', () => {
	it('confirma 0 etiquetas <form> y que <select> inicial NO ensucia dirty', async () => {
		const screen = await render(StandaloneModesHarness, { initialMode: 'auto' });
		expect(document.querySelectorAll('form').length).toBe(0);
		await expect.element(screen.getByTestId('state-dirty')).toHaveTextContent('false');
		await expect.element(screen.getByTestId('state-valid')).toHaveTextContent('true');
		await expect.element(screen.getByTestId('state-submitted')).toHaveTextContent('false');
	});

	it('modo "live" fuera de <form>: debounce en error nuevo, limpieza al instante al corregir y validación inmediata al blur', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'live',
			initialDebounce: 140
		});
		expect(document.querySelectorAll('form').length).toBe(0);

		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;

		// Escribir valor inválido: NO debe aparecer antes del debounce
		setInputValue(nombre, 'ab');
		await sleep(40);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Tras el debounce: aparece el error y aria-invalid="true"
		await sleep(140);
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
		expect(nombre.getAttribute('aria-invalid')).toBe('true');

		// Corregir a válido: limpia el error AL INSTANTE sin esperar 140ms
		setInputValue(nombre, 'abc');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();
		expect(nombre.getAttribute('aria-invalid')).toBeNull();

		// Volver a inválido y hacer blur antes del debounce: cancela timer y valida AL INSTANTE
		setInputValue(nombre, 'x');
		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await sleep(25);
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
		await expect.element(screen.getByTestId('state-touched-nombre')).toHaveTextContent('true');
	});

	it('modo "auto" fuera de <form>: silencioso al escribir por primera vez, valida al blur (si dirty), luego live, y validate() activa submitted', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'auto',
			initialDebounce: 80
		});
		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;
		const calle = screen.getByTestId('in-calle').element() as HTMLInputElement;

		// 1. Focus + blur en campo NO modificado (dirty=false): NO molesta aún, pero marca touched
		nombre.focus();
		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await sleep(120);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();
		await expect.element(screen.getByTestId('state-touched-nombre')).toHaveTextContent('true');

		// 2. Ahora que ya fue touched, al escribir inválido entra en comportamiento live con debounce
		setInputValue(nombre, 'a');
		await sleep(130);
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');

		// 3. En un campo nuevo (calle, untouched), escribir inválido NO muestra error mientras no haga blur
		setInputValue(calle, 'x');
		await sleep(160);
		expect(screen.container.querySelector('[data-testid="err-calle"]')).toBeNull();

		// Al hacer blur en calle (dirty=true): valida de inmediato
		calle.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await expect.element(screen.getByTestId('err-calle')).toHaveTextContent('Calle corta');

		// Corregir calle limpia al instante
		setInputValue(calle, 'Av. Nueva 99');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-calle"]')).toBeNull();

		// 4. Botón standalone validate() activa submitted=true y valida precio faltante
		await screen.getByTestId('btn-validate').click();
		await expect.element(screen.getByTestId('state-submitted')).toHaveTextContent('true');
		await expect.element(screen.getByTestId('err-precio')).toBeVisible();
	});

	it('modo "blur" fuera de <form>: valida al blur incluso sin escribir, limpia al instante al corregir y no vuelve a molestar hasta el siguiente blur', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'blur',
			initialDebounce: 60
		});
		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;

		// Escribir inválido sin salir: NO muestra error incluso esperando más que debounce
		setInputValue(nombre, 'a');
		await sleep(120);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Blur muestra el error inmediatamente
		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');

		// Corregir limpia al instante sin necesidad de blur
		setInputValue(nombre, 'teclado');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Volver a poner inválido sin blur: NO debe mostrar error hasta blur
		setInputValue(nombre, 't');
		await sleep(120);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
	});

	it('modo "submit" fuera de <form>: ignora input y blur, valida solo en submit()/validate() y enfoca el primer campo inválido', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'submit',
			initialDebounce: 50
		});
		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;

		setInputValue(nombre, 'a');
		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await sleep(100);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Pulsar botón standalone submit() -> muestra errores y enfoca `nombre`
		await screen.getByTestId('btn-submit').click();
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
		expect(document.activeElement).toBe(nombre);

		// Corregir limpia error al instante
		setInputValue(nombre, 'Mouse Pro');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Volver a inválido + blur sigue sin mostrar error hasta el próximo submit
		setInputValue(nombre, 'M');
		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await sleep(80);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();
	});

	it('cambio reactivo de validateOn: () => mode en caliente sobre controles sueltos', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'submit',
			initialDebounce: 40
		});
		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;

		// En 'submit', escribir inválido no muestra error
		setInputValue(nombre, 'a');
		await sleep(90);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		// Cambiar dinámicamente a 'live' SIN recrear svexValid
		await screen.getByTestId('set-live').click();
		setInputValue(nombre, 'ab');
		await sleep(90);
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');

		// Corregir, cambiar a 'blur' y probar que ahora espera a blur
		setInputValue(nombre, 'abcd');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		await screen.getByTestId('set-blur').click();
		setInputValue(nombre, 'a');
		await sleep(90);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();

		nombre.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
	});

	it('controles discretos (<select>, checkbox, checkbox-group) validan al instante en auto/live y esperan en submit', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'auto',
			initialDebounce: 300
		});
		const acepta = screen.getByTestId('in-acepta').element() as HTMLInputElement;
		const prioridad = screen.getByTestId('in-prioridad').element() as HTMLSelectElement;
		const tagSvelte = screen.getByTestId('in-tag-svelte').element() as HTMLInputElement;

		// Desmarcar checkbox obligatorio en modo 'auto': valida AL INSTANTE (sin esperar 300ms ni blur)
		acepta.checked = false;
		acepta.dispatchEvent(new Event('change', { bubbles: true }));
		await sleep(30);
		await expect.element(screen.getByTestId('err-acepta')).toHaveTextContent('Debes aceptar');

		// Volver a marcar limpia al instante
		acepta.checked = true;
		acepta.dispatchEvent(new Event('change', { bubbles: true }));
		await sleep(30);
		expect(screen.container.querySelector('[data-testid="err-acepta"]')).toBeNull();

		// Select a opción vacía inválida en 'auto': valida al instante
		prioridad.value = '';
		prioridad.dispatchEvent(new Event('change', { bubbles: true }));
		await sleep(30);
		await expect
			.element(screen.getByTestId('err-prioridad'))
			.toHaveTextContent('Prioridad inválida');

		// Desmarcar último checkbox del grupo tags: muestra error de minLength(1) al instante
		tagSvelte.checked = false;
		tagSvelte.dispatchEvent(new Event('change', { bubbles: true }));
		await sleep(30);
		await expect.element(screen.getByTestId('err-tags')).toHaveTextContent('Elige al menos 1 tag');

		// En modo 'submit', desmarcar acepta NO muestra error hasta submit
		await screen.getByTestId('btn-reset').click();
		await screen.getByTestId('set-submit').click();
		acepta.checked = false;
		acepta.dispatchEvent(new Event('change', { bubbles: true }));
		await sleep(40);
		expect(screen.container.querySelector('[data-testid="err-acepta"]')).toBeNull();
	});

	it('archivos fuera de <form> validan al instante incluso en modo "submit" y respetan maxTotalBytes + remove()', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'submit',
			maxTotalBytes: 500
		});
		const fileInput = screen.getByTestId('in-archivos').element() as HTMLInputElement;

		// 1. Archivo .txt inválido -> rechazo inmediato incluso en modo 'submit'
		const txt = new File(['hola'], 'malo.txt', { type: 'text/plain' });
		setFileInput(fileInput, [txt]);
		await expect.element(screen.getByTestId('err-archivos')).toHaveTextContent('Solo PNG');

		// 2. Dos PNGs válidos que juntos superan maxTotalBytes (600 > 500 bytes)
		const png1 = new File([new Uint8Array(300)], 'a.png', { type: 'image/png' });
		const png2 = new File([new Uint8Array(300)], 'b.png', { type: 'image/png' });
		setFileInput(fileInput, [png1, png2]);
		await expect.element(screen.getByTestId('err-form')).toHaveTextContent('Presupuesto excedido');

		// 3. Quitar uno de los archivos baja a 300 <= 500 y limpia el error $form inmediatamente
		await screen.getByTestId('remove-file-1').click();
		await sleep(40);
		expect(screen.container.querySelector('[data-testid="err-form"]')).toBeNull();
	});

	it('validación parcial validate(["slug"]) fuera de <form> ejecuta fieldValidators async y aborta peticiones obsoletas', async () => {
		const abortedFlags: boolean[] = [];
		let callCount = 0;
		const onSlugCheck = vi.fn(async (val: string, signal: AbortSignal) => {
			const myCall = ++callCount;
			signal.addEventListener('abort', () => abortedFlags.push(true));
			await sleep(myCall === 1 ? 350 : 20);
			if (signal.aborted) return null;
			return val === 'ocupado' ? 'Slug ocupado' : null;
		});

		const screen = await render(StandaloneModesHarness, {
			initialMode: 'live',
			initialDebounce: 15,
			onSlugCheck
		});
		const slug = screen.getByTestId('in-slug').element() as HTMLInputElement;

		// Disparar validación live lenta y apenas arranque llamar a validate(['slug']) para abortar la anterior
		setInputValue(slug, 'ocupado');
		await vi.waitFor(() => {
			expect(onSlugCheck).toHaveBeenCalledTimes(1);
		});
		await screen.getByTestId('btn-validate-slug').click();

		await expect.element(screen.getByTestId('err-slug')).toHaveTextContent('Slug ocupado');
		await expect
			.element(screen.getByTestId('state-partial'))
			.toHaveTextContent('partial:err:Slug ocupado');
		expect(abortedFlags.length).toBeGreaterThanOrEqual(1);

		// Cambiar a slug libre y revalidar parcialmente
		setInputValue(slug, 'libre-123');
		await screen.getByTestId('btn-validate-slug').click();
		await expect.element(screen.getByTestId('state-partial')).toHaveTextContent('partial:ok');
		expect(screen.container.querySelector('[data-testid="err-slug"]')).toBeNull();
	});

	it('funciona idénticamente con Zod v4 fuera de <form> y limpia desmontaje condicional {#if}', async () => {
		const screen = await render(StandaloneModesHarness, {
			engine: 'zod',
			initialMode: 'live',
			initialDebounce: 40
		});
		expect(document.querySelectorAll('form').length).toBe(0);

		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;
		const precio = screen.getByTestId('in-precio').element() as HTMLInputElement;
		const extra = screen.getByTestId('in-extra').element() as HTMLTextAreaElement;

		setInputValue(nombre, 'ab');
		await sleep(90);
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');

		setInputValue(extra, 'x');
		await sleep(90);
		await expect.element(screen.getByTestId('err-extra')).toHaveTextContent('Nota corta');

		// Corregir extraNota -> limpia al instante, desmontar {#if} preserva el valor (soporte wizards multi-paso)
		setInputValue(extra, 'nota valida');
		await sleep(25);
		expect(screen.container.querySelector('[data-testid="err-extra"]')).toBeNull();

		await screen.getByTestId('toggle-extra').click();
		expect(screen.container.querySelector('[data-testid="in-extra"]')).toBeNull();

		// Remontar {#if} restaura automáticamente el valor desde data sin perderlo
		await screen.getByTestId('toggle-extra').click();
		const remountedExtra = screen.getByTestId('in-extra').element() as HTMLTextAreaElement;
		expect(remountedExtra.value).toBe('nota valida');

		// Desmontar de nuevo y enviar con Zod v4 -> submit OK preservando datos del paso anterior
		await screen.getByTestId('toggle-extra').click();
		setInputValue(nombre, 'Teclado Zod');
		setInputValue(precio, '49.5');
		await screen.getByTestId('btn-submit').click();
		await expect.element(screen.getByTestId('state-result')).toHaveTextContent('submit:ok');
	});

	it('modo "eager" fuera de <form>: valida inmediatamente al montar (sin submitted) y limpia al escribir en 0 ms', async () => {
		const screen = await render(StandaloneModesHarness, {
			initialMode: 'eager',
			initialDebounce: 400
		});
		const nombre = screen.getByTestId('in-nombre').element() as HTMLInputElement;

		// Al montar en modo 'eager', los errores iniciales ya se reflejan sin esperar blur ni submit
		await expect.element(screen.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
		await expect.element(screen.getByTestId('state-submitted')).toHaveTextContent('false');
		await expect.element(screen.getByTestId('state-valid')).toHaveTextContent('false');

		// Corregir nombre valida en 0 ms (ignora debounce) y limpia el error al instante
		setInputValue(nombre, 'Monitor Pro');
		await sleep(30);
		expect(screen.container.querySelector('[data-testid="err-nombre"]')).toBeNull();
	});
});
