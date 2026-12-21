import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ConvexError } from 'convex/values';
import type { FunctionReference } from 'convex/server';
import * as v from 'valibot';
import {
	computeFileSha256,
	configureSvexValid,
	resetSvexValidConfig,
	svexUpload,
	svexValid,
	type SvexConvexClient,
	type SvexRegisterUploadMutationRef,
	type SvexSubmitContext,
	type SvexUploadAdapter,
	type SvexUploadContext,
	type SvexUploadMutationRef
} from '../../src/lib/index.js';
import { svexMsg } from '../../src/lib/convex/index.js';
import FormTestHarness from './FormTestHarness.svelte';
import StandaloneAndFilesHarness from './StandaloneAndFilesHarness.svelte';
import ForAndRealtimeHarness from './ForAndRealtimeHarness.svelte';
import AdvancedValidationHarness from './AdvancedValidationHarness.svelte';
import EditExistingFilesHarness from './EditExistingFilesHarness.svelte';
import FilesOnlyHarness from './FilesOnlyHarness.svelte';
import ClientEndpointsHarness from './ClientEndpointsHarness.svelte';

const mockMutationRef = { _type: 'mutation' } as unknown as FunctionReference<'mutation'>;

function createMockClient(
	impl: (ref: unknown, args: unknown) => Promise<unknown>
): SvexConvexClient {
	return {
		mutation: vi.fn((ref, args) => impl(ref, args)) as unknown as SvexConvexClient['mutation']
	};
}

afterEach(() => {
	resetSvexValidConfig();
});

describe('svexValid — componente con <form> y controles nativos', () => {
	it('no inyecta atributos basura en <form {...p.form}> y enfoca primer campo inválido', async () => {
		const { component } = await render(FormTestHarness, { validateOn: 'auto' });
		const harness = component as unknown as {
			getController: () => { form: Record<PropertyKey, unknown> };
		};
		const controller = harness.getController();

		// Solo el símbolo de attachment es enumerable; cero propiedades string enumerables
		expect(Object.keys(controller.form)).toEqual([]);

		await userEvent.click(page.getByTestId('btn-submit'));

		await expect.element(page.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');
		await expect.element(page.getByTestId('input-nombre')).toHaveAttribute('aria-invalid', 'true');
		await expect.element(page.getByTestId('input-nombre')).toHaveFocus();
	});

	it('deduce tipos nativos (text, number, select, checkbox, radio, checkbox group, textarea) y envía a Convex', async () => {
		const calls: unknown[] = [];
		const client = createMockClient((_ref, args) => {
			calls.push(args);
			return Promise.resolve(svexMsg('success', 'Producto guardado', { id: 'p_1' }));
		});
		const onMessageSpy = vi.fn();
		const onSuccessSpy = vi.fn();

		await render(FormTestHarness, {
			client,
			mutationRef: mockMutationRef,
			onMessageSpy,
			onSuccessSpy
		});

		await userEvent.fill(page.getByTestId('input-nombre'), '  Cafetera Pro  ');
		await userEvent.fill(page.getByTestId('input-precio'), '149.5');
		await userEvent.selectOptions(page.getByTestId('select-categoria'), 'electronica');
		await userEvent.click(page.getByTestId('check-activo'));
		await userEvent.click(page.getByTestId('radio-alta'));
		await userEvent.click(page.getByTestId('tag-nuevo'));
		await userEvent.click(page.getByTestId('tag-oferta'));
		await userEvent.fill(page.getByTestId('textarea-notas'), 'Envío rápido');

		await userEvent.click(page.getByTestId('btn-submit'));

		await expect
			.element(page.getByTestId('form-message'))
			.toHaveTextContent('success:Producto guardado');
		expect(calls).toEqual([
			{
				nombre: 'Cafetera Pro',
				precio: 149.5,
				categoria: 'electronica',
				activo: true,
				prioridad: 'alta',
				tags: ['nuevo', 'oferta'],
				notas: 'Envío rápido'
			}
		]);
		expect(onMessageSpy).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'success', text: 'Producto guardado' })
		);
		expect(onSuccessSpy).toHaveBeenCalledTimes(1);
		// Reset automático tras éxito en creación
		await expect.element(page.getByTestId('input-nombre')).toHaveValue('');
	});

	it('debounce inteligente: en modo live limpia error al instante cuando se corrige', async () => {
		await render(FormTestHarness, { validateOn: 'live', debounce: 80 });

		const input = page.getByTestId('input-nombre');
		await userEvent.fill(input, 'ab');
		await expect.element(page.getByTestId('err-nombre')).toHaveTextContent('Mínimo 3 caracteres');

		// Al escribir el tercer carácter el error desaparece inmediatamente
		await userEvent.fill(input, 'abc');
		await expect.element(page.getByTestId('err-nombre')).not.toBeInTheDocument();
	});

	it('mapea errores de validación del servidor (retorno sin throw y ConvexError)', async () => {
		const clientReturn = createMockClient(() =>
			Promise.resolve({
				__svex: 'validation',
				issues: [{ path: 'nombre', message: 'Ya existe este nombre' }]
			})
		);

		await render(FormTestHarness, { client: clientReturn, mutationRef: mockMutationRef });
		await userEvent.fill(page.getByTestId('input-nombre'), 'Duplicado');
		await userEvent.fill(page.getByTestId('input-precio'), '10');
		await userEvent.click(page.getByTestId('btn-submit'));

		await expect.element(page.getByTestId('err-nombre')).toHaveTextContent('Ya existe este nombre');

		// Salir del campo (blur) SIN editarlo NO debe borrar el error proveniente del servidor
		const nombreEl = page.getByTestId('input-nombre').element() as HTMLInputElement;
		nombreEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await new Promise((r) => setTimeout(r, 40));
		await expect.element(page.getByTestId('err-nombre')).toHaveTextContent('Ya existe este nombre');

		// Al editar el campo sí se limpia el error del servidor inmediatamente
		await userEvent.fill(page.getByTestId('input-nombre'), 'Nombre Nuevo');
		await expect.element(page.getByTestId('err-nombre')).not.toBeInTheDocument();
	});

	it('maneja ConvexError con svexFailForm y configuración global configureSvexValid', async () => {
		const globalOnMessage = vi.fn();
		configureSvexValid({ onMessage: globalOnMessage });

		const clientThrow = createMockClient(() => Promise.reject(new ConvexError('Sin permisos')));

		await render(FormTestHarness, { client: clientThrow, mutationRef: mockMutationRef });
		await userEvent.fill(page.getByTestId('input-nombre'), 'Producto');
		await userEvent.fill(page.getByTestId('input-precio'), '25');
		await userEvent.click(page.getByTestId('btn-submit'));

		await expect.element(page.getByTestId('form-message')).toHaveTextContent('error:Sin permisos');
		expect(globalOnMessage).toHaveBeenCalledWith({ type: 'error', text: 'Sin permisos' });
	});
});

describe('svexValid sin <form>, subida instantánea, preview y svexUpload', () => {
	it('valida y sube archivos sin <form>, muestra preview, permite quitar y cancela subida', async () => {
		const calls: unknown[] = [];
		const client = createMockClient((_ref, args) => {
			calls.push(args);
			return Promise.resolve({ ok: true });
		});

		const uploadAdapter: SvexUploadAdapter = vi.fn(async (file: File, ctx: SvexUploadContext) => {
			ctx.onProgress({
				percent: 50,
				loaded: Math.floor(file.size / 2),
				total: file.size,
				remaining: Math.ceil(file.size / 2)
			});
			await new Promise((r) => setTimeout(r, 20));
			if (ctx.signal.aborted) {
				const err = new Error('Subida cancelada');
				err.name = 'AbortError';
				throw err;
			}
			ctx.onProgress({ percent: 100, loaded: file.size, total: file.size, remaining: 0 });
			return `st_${file.name}`;
		});

		await render(StandaloneAndFilesHarness, {
			client,
			mutationRef: mockMutationRef,
			uploadAdapter
		});

		const fileInput = page.getByTestId('standalone-fotos');
		const badFile = new File(['hello'], 'doc.txt', { type: 'text/plain' });
		await userEvent.upload(fileInput, badFile);

		// Validación inmediata sin debounce en <input type="file">
		await expect
			.element(page.getByTestId('standalone-err-fotos'))
			.toHaveTextContent('Solo PNG o JPG');

		// Quitar archivo con item.remove()
		await userEvent.click(page.getByTestId('file-remove'));
		await expect.element(page.getByTestId('file-item')).not.toBeInTheDocument();

		// Subir archivo válido y enviar sin <form>
		const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'foto.png', {
			type: 'image/png'
		});
		await userEvent.fill(page.getByTestId('standalone-titulo'), 'Camisa Azul');
		await userEvent.upload(fileInput, pngFile);

		await expect.element(page.getByTestId('file-name')).toHaveTextContent('foto.png');
		const previewEl = page.getByTestId('file-preview').element();
		expect(previewEl.textContent).toMatch(/^blob:/);

		await userEvent.click(page.getByTestId('standalone-submit'));

		await vi.waitFor(() => {
			expect(calls).toEqual([{ titulo: 'Camisa Azul', fotos: ['st_foto.png'] }]);
		});
	});

	it('subida instantánea al seleccionar archivo en onchange sin <form>', async () => {
		const calls: unknown[] = [];
		const client = createMockClient((_ref, args) => {
			calls.push(args);
			return Promise.resolve({ ok: true });
		});

		const uploadAdapter: SvexUploadAdapter = vi.fn((file: File) =>
			Promise.resolve(`st_${file.name}`)
		);

		await render(StandaloneAndFilesHarness, {
			client,
			mutationRef: mockMutationRef,
			uploadAdapter
		});

		const avatarFile = new File([new Uint8Array([1, 2, 3])], 'avatar.png', { type: 'image/png' });
		await userEvent.upload(page.getByTestId('instant-foto'), avatarFile);

		await vi.waitFor(() => {
			expect(calls).toEqual([{ foto: 'st_avatar.png' }]);
		});
	});

	it('al editar File[] con archivos ya guardados (SvexExistingFile), añadir nuevos los conserva y solo sube los nuevos', async () => {
		const uploadedNames: string[] = [];
		const submittedPayloads: unknown[] = [];
		const client = createMockClient((_ref, args) => {
			submittedPayloads.push(args);
			return Promise.resolve({ ok: true });
		});

		const uploadAdapter: SvexUploadAdapter = vi.fn((file: File) => {
			uploadedNames.push(file.name);
			return Promise.resolve(`st_new_${file.name}`);
		});

		await render(EditExistingFilesHarness, {
			client,
			mutationRef: mockMutationRef,
			uploadAdapter,
			initialFiles: [
				{ storageId: 'st_keep_1', name: 'guardada-1.png', size: 120, type: 'image/png' },
				{ storageId: 'st_remove_2', name: 'guardada-2.png', size: 120, type: 'image/png' }
			]
		});

		// Inicialmente muestra las 2 imágenes guardadas
		await expect.element(page.getByText('guardada-1.png (saved)')).toBeVisible();
		await expect.element(page.getByText('guardada-2.png (saved)')).toBeVisible();

		// Seleccionar un archivo nuevo en <input type="file" multiple>: debe CONSERVAR las 2 guardadas (= 3)
		const extra = new File([new Uint8Array([1, 2, 3])], 'extra.png', { type: 'image/png' });
		await userEvent.upload(page.getByTestId('edit-files-input'), extra);
		await expect.element(page.getByText('extra.png (new)')).toBeVisible();
		await expect.element(page.getByText('guardada-1.png (saved)')).toBeVisible();
		await expect.element(page.getByText('guardada-2.png (saved)')).toBeVisible();

		// Quitar la segunda guardada ('st_remove_2') y enviar
		await userEvent.click(page.getByTestId('edit-remove-1'));
		await expect.element(page.getByText('guardada-2.png (saved)')).not.toBeInTheDocument();

		await userEvent.click(page.getByTestId('edit-submit'));
		await vi.waitFor(() => {
			expect(submittedPayloads.length).toBe(1);
		});

		// SOLO subió 'extra.png' sin re-subir 'st_keep_1'
		expect(uploadedNames).toEqual(['extra.png']);
		expect(submittedPayloads[0]).toEqual({
			imagenesIds: ['st_keep_1', 'st_new_extra.png']
		});
	});

	it('svexUpload standalone soporta sendMany con progreso agregado y rollback en fallo parcial', async () => {
		const rolledBack: string[][] = [];
		let count = 0;

		const uploader = svexUpload(
			(file, ctx) => {
				count++;
				if (count === 2) {
					return Promise.reject(new Error('Fallo en segundo archivo'));
				}
				ctx.onProgress({ percent: 100, loaded: file.size, total: file.size, remaining: 0 });
				return Promise.resolve(`id_${file.name}`);
			},
			{
				concurrency: 1,
				onUploadRollback: (ids) => {
					rolledBack.push(ids);
				}
			}
		);

		const f1 = new File(['aaa'], 'uno.png', { type: 'image/png' });
		const f2 = new File(['bbb'], 'dos.png', { type: 'image/png' });

		await expect(uploader.sendMany([f1, f2])).rejects.toThrow('Fallo en segundo archivo');
		expect(rolledBack).toEqual([['id_uno.png']]);
		expect(uploader.uploading).toBe(false);
		expect(uploader.error).toBe('Fallo en segundo archivo');
	});
});

describe('svexValid tiempo real, .for() y svexMutation', () => {
	it('sincroniza initial reactivo cuando !dirty y protege ediciones mostrando hasServerUpdate cuando dirty', async () => {
		const client = createMockClient(() => Promise.resolve(svexMsg('Actualizado')));

		const { component } = await render(ForAndRealtimeHarness, {
			client,
			editRef: mockMutationRef,
			deleteRef: mockMutationRef,
			initialDoc: { id: 'p1', nombre: 'Inicial' },
			items: [
				{ id: 'r1', nombre: 'Fila 1' },
				{ id: 'r2', nombre: 'Fila 2' }
			]
		});
		const harness = component as unknown as { pushServerUpdate: (next: string) => void };

		await expect.element(page.getByTestId('live-nombre')).toHaveValue('Inicial');

		// Actualización remota cuando !dirty -> sincroniza automáticamente
		harness.pushServerUpdate('Remoto 1');
		await expect.element(page.getByTestId('live-nombre')).toHaveValue('Remoto 1');
		await expect.element(page.getByTestId('live-has-update')).toHaveTextContent('no');

		// Usuario edita -> dirty = true -> cambio remoto NO pisa el input y enciende hasServerUpdate
		await userEvent.fill(page.getByTestId('live-nombre'), 'Mi edición local');
		await expect.element(page.getByTestId('live-dirty')).toHaveTextContent('yes');

		harness.pushServerUpdate('Remoto 2');
		await expect.element(page.getByTestId('live-has-update')).toHaveTextContent('yes');
		await expect.element(page.getByTestId('live-nombre')).toHaveValue('Mi edición local');

		// Al pulsar Sincronizar adopta el cambio del servidor
		await userEvent.click(page.getByTestId('btn-sync'));
		await expect.element(page.getByTestId('live-nombre')).toHaveValue('Remoto 2');
		await expect.element(page.getByTestId('live-has-update')).toHaveTextContent('no');
		await expect.element(page.getByTestId('live-dirty')).toHaveTextContent('no');
	});

	it('aísla pending por fila en svexMutation.for() y protege contra doble clic', async () => {
		let resolveDelete!: () => void;
		const deleteCalls: unknown[] = [];
		const client = createMockClient((_ref, args) => {
			deleteCalls.push(args);
			return new Promise<void>((res) => {
				resolveDelete = res;
			});
		});

		await render(ForAndRealtimeHarness, {
			client,
			editRef: mockMutationRef,
			deleteRef: mockMutationRef,
			initialDoc: { id: 'p1', nombre: 'Inicial' },
			items: [
				{ id: 'r1', nombre: 'Fila 1' },
				{ id: 'r2', nombre: 'Fila 2' }
			]
		});

		await userEvent.click(page.getByTestId('row-del-r1'));

		await expect.element(page.getByTestId('row-del-r1')).toHaveTextContent('Eliminando...');
		await expect.element(page.getByTestId('row-del-r1')).toBeDisabled();
		// La fila r2 permanece independiente y habilitada
		await expect.element(page.getByTestId('row-del-r2')).toHaveTextContent('Eliminar');
		await expect.element(page.getByTestId('row-del-r2')).not.toBeDisabled();

		resolveDelete();
		await expect.element(page.getByTestId('row-del-r1')).toHaveTextContent('Eliminar');
		expect(deleteCalls).toEqual([{ id: 'r1' }]);
	});
});

describe('Hardening avanzado cliente (maxTotalBytes, fieldValidators con AbortSignal, onFileUploaded y SHA-256)', () => {
	it('bloquea subida antes de llamar al adaptador si excede maxTotalBytes y ejecuta onFileUploaded cuando cabe', async () => {
		const uploadAdapter: SvexUploadAdapter = vi.fn((file: File) =>
			Promise.resolve(`st_${file.name}`)
		);
		const uploadedHook = vi.fn();
		const client = createMockClient(() => Promise.resolve({ ok: true }));

		await render(AdvancedValidationHarness, {
			client,
			mutationRef: mockMutationRef,
			uploadAdapter,
			maxTotalBytes: 10,
			onFileUploaded: uploadedHook
		});

		await userEvent.fill(page.getByTestId('adv-slug'), 'mi-producto');
		await userEvent.upload(page.getByTestId('adv-files'), [
			new File(['123456'], 'a.png', { type: 'image/png' }),
			new File(['123456'], 'b.png', { type: 'image/png' })
		]);
		await userEvent.click(page.getByTestId('adv-submit'));

		await expect
			.element(page.getByTestId('adv-err-form'))
			.toHaveTextContent('Presupuesto total excedido');
		expect(uploadAdapter).not.toHaveBeenCalled();

		// Ahora con archivo dentro del presupuesto -> sube y dispara onFileUploaded
		const small = new File(['1234'], 'ok.png', { type: 'image/png' });
		await userEvent.upload(page.getByTestId('adv-files'), small);
		await userEvent.click(page.getByTestId('adv-submit'));

		await vi.waitFor(() => {
			expect(uploadedHook).toHaveBeenCalledWith('st_ok.png', small);
		});
	});

	it('aborta fieldValidators asíncronos anteriores con AbortSignal al seguir escribiendo', async () => {
		const signals: AbortSignal[] = [];

		await render(AdvancedValidationHarness, {
			onSlugValidate: async (val: string, ctx: { signal: AbortSignal }) => {
				signals.push(ctx.signal);
				await new Promise((r) => setTimeout(r, val === 'libre-1' ? 400 : 20));
				if (ctx.signal.aborted) return null;
				return val === 'ocupado' ? 'Slug ya en uso' : null;
			}
		});

		const input = page.getByTestId('adv-slug');
		await userEvent.fill(input, 'ocupado');
		await expect.element(page.getByTestId('adv-err-slug')).toHaveTextContent('Slug ya en uso');

		// Disparar un validador lento ('libre-1') y, apenas arranque, escribir 'libre-2' para abortarlo
		await userEvent.fill(input, 'libre-1');
		await vi.waitFor(() => {
			expect(signals.length).toBeGreaterThanOrEqual(2);
		});
		await userEvent.fill(input, 'libre-2');

		await vi.waitFor(() => {
			expect(signals.length).toBeGreaterThanOrEqual(3);
			expect(signals[1]?.aborted).toBe(true);
		});
		await expect.element(page.getByTestId('adv-err-slug')).not.toBeInTheDocument();
	});

	it('computeFileSha256 calcula el digest real SHA-256 en el navegador', async () => {
		const file = new File(['abc'], 'abc.txt', { type: 'text/plain' });
		const hex = await computeFileSha256(file);
		// SHA-256 oficial de "abc"
		expect(hex).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});

	it('hereda upload y registerUpload globales de configureSvexValid en formularios de SOLO archivos', async () => {
		const registerRef = {
			_type: 'mutation',
			__name: 'uploads:registrarSubida'
		} as unknown as FunctionReference<'mutation'>;
		const saveRef = {
			_type: 'mutation',
			__name: 'medios:subirSoloArchivo'
		} as unknown as FunctionReference<'mutation'>;
		const calls: Array<{ ref: unknown; args: unknown }> = [];

		configureSvexValid({
			upload: vi.fn((file: File) => Promise.resolve(`st_${file.name}`)),
			registerUpload: registerRef
		});

		const client = createMockClient((ref, args) => {
			calls.push({ ref, args });
			return Promise.resolve(svexMsg('success', 'Subido'));
		});

		await render(FilesOnlyHarness, { client, mutationRef: saveRef });

		await userEvent.upload(
			page.getByTestId('only-file-input'),
			new File(['hola'], 'doc.txt', { type: 'text/plain' })
		);
		await expect.element(page.getByTestId('only-file-err')).toHaveTextContent('Solo PNG o JPG');

		await userEvent.upload(
			page.getByTestId('only-file-input'),
			new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'solo.png', { type: 'image/png' })
		);
		await expect.element(page.getByTestId('only-file-err')).not.toBeInTheDocument();
		await userEvent.click(page.getByTestId('only-file-submit'));

		await vi.waitFor(() => {
			expect(calls).toEqual([
				{ ref: registerRef, args: { storageId: 'st_solo.png' } },
				{ ref: saveRef, args: { archivoId: 'st_solo.png' } }
			]);
		});
	});
});

describe('v0.2.0: handler async (+server.ts), setIssues(), ctx.fail() y uploadArgs/registerUploadArgs', () => {
	it('mantiene pending=true durante handler async, auto-mapea { ok:false, issues } de svexSafeValid, vuelve al paso 1 y evita reset en error', async () => {
		let resolveFetch!: (val: unknown) => void;
		let callCount = 0;

		const { component } = await render(ClientEndpointsHarness, {
			mode: 'handler',
			handlerFn: () => {
				callCount++;
				return new Promise((resolve) => {
					resolveFetch = resolve;
				});
			}
		});

		const harness = component as unknown as {
			getStep: () => number;
			setStep: (n: 1 | 2) => void;
		};

		await userEvent.fill(page.getByTestId('ep-nombre'), 'Ana Maria');
		await userEvent.fill(page.getByTestId('ep-whatsapp'), '70012345');
		await userEvent.fill(page.getByTestId('ep-nota'), 'Paso 2');
		harness.setStep(2);

		// Enviar: mientras el fetch async está en curso, pending === true y el botón está disabled
		await userEvent.click(page.getByTestId('ep-submit'));
		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('true');
		await expect.element(page.getByTestId('ep-submit')).toBeDisabled();
		expect(callCount).toBe(1);

		// Simular HTTP 400 de svexSafeValid -> regresa al Paso 1, enfoca whatsapp y NO resetea inputs
		resolveFetch({
			ok: false,
			code: 'VALIDATION_ERROR',
			issues: [{ path: 'whatsapp', message: 'Número WhatsApp ya registrado' }]
		});

		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('false');
		await expect
			.element(page.getByTestId('ep-err-whatsapp'))
			.toHaveTextContent('Número WhatsApp ya registrado');
		await expect.element(page.getByTestId('ep-step')).toHaveTextContent('1');
		await expect.element(page.getByTestId('ep-last-error-type')).toHaveTextContent('validation');
		await expect.element(page.getByTestId('ep-whatsapp')).toHaveFocus();
		await expect.element(page.getByTestId('ep-nombre')).toHaveValue('Ana Maria');

		// Corregir whatsapp y probar throw Error (429 BANK_QUEUE_BUSY) -> conserva inputs y llena serverError
		await userEvent.fill(page.getByTestId('ep-whatsapp'), '70099999');
		await userEvent.click(page.getByTestId('ep-submit'));
		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('true');

		resolveFetch(Promise.reject(new Error('429 BANK_QUEUE_BUSY')));
		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('false');
		await expect
			.element(page.getByTestId('ep-server-error'))
			.toHaveTextContent('429 BANK_QUEUE_BUSY');
		await expect.element(page.getByTestId('ep-last-error-type')).toHaveTextContent('server');
		await expect.element(page.getByTestId('ep-nombre')).toHaveValue('Ana Maria');

		// Envío exitoso retornando svexMsg -> actualiza result, message y resetea por defecto
		await userEvent.click(page.getByTestId('ep-submit'));
		resolveFetch(svexMsg('success', 'QR generado', { qrId: 'qr_99' }));

		await expect.element(page.getByTestId('ep-msg')).toHaveTextContent('success:QR generado');
		await expect
			.element(page.getByTestId('ep-result'))
			.toHaveTextContent(
				'{"__svex":"message","type":"success","text":"QR generado","data":{"qrId":"qr_99"}}'
			);
		await expect.element(page.getByTestId('ep-nombre')).toHaveValue('');
	});

	it('soporta ctx.fail(), onSuccess async sin 2do argumento y f.setIssues() manual con bloqueo __proto__', async () => {
		let resolveAsyncOnSuccess!: () => void;

		const { component } = await render(ClientEndpointsHarness, {
			mode: 'onSuccess',
			resetOnSuccess: false,
			onSuccessFn: async (
				data: unknown,
				ctx: SvexSubmitContext<{ nombre: string; whatsapp: string; paso2Nota?: string }>
			) => {
				expect(data).toMatchObject({ nombre: 'Carlos', whatsapp: '70011223' });
				await new Promise<void>((res) => {
					resolveAsyncOnSuccess = res;
				});
				ctx.fail({ nombre: 'Reservado', $form: 'Revisa el paso 1' });
			}
		});

		const harness = component as unknown as {
			getController: () => { errors: { all: ReadonlyArray<{ path: string; message: string }> } };
			applyExternalIssues: (
				issues: Array<{ path: string; message: string }>,
				focus?: boolean
			) => void;
		};

		await userEvent.fill(page.getByTestId('ep-nombre'), 'Carlos');
		await userEvent.fill(page.getByTestId('ep-whatsapp'), '70011223');

		await userEvent.click(page.getByTestId('ep-submit'));
		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('true');

		resolveAsyncOnSuccess();
		await expect.element(page.getByTestId('ep-pending')).toHaveTextContent('false');
		await expect.element(page.getByTestId('ep-err-nombre')).toHaveTextContent('Reservado');
		await expect.element(page.getByTestId('ep-err-form')).toHaveTextContent('Revisa el paso 1');

		// f.setIssues manual: sanitiza __proto__, aplica errores reales y respeta focus: false
		const notaEl = page.getByTestId('ep-nota').element() as HTMLInputElement;
		notaEl.focus();
		harness.applyExternalIssues(
			[
				{ path: '__proto__', message: 'polluted' },
				{ path: 'whatsapp', message: 'Error externo desde botón' }
			],
			false
		);
		await expect
			.element(page.getByTestId('ep-err-whatsapp'))
			.toHaveTextContent('Error externo desde botón');
		expect(document.activeElement).toBe(notaEl);
		expect(harness.getController().errors.all).toEqual([
			{ path: 'whatsapp', message: 'Error externo desde botón' }
		]);

		// Al hacer blur en whatsapp SIN editar, serverErrorFields protege el error de setIssues
		const whatsappEl = page.getByTestId('ep-whatsapp').element() as HTMLInputElement;
		whatsappEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await new Promise((r) => setTimeout(r, 40));
		await expect
			.element(page.getByTestId('ep-err-whatsapp'))
			.toHaveTextContent('Error externo desde botón');
	});

	it('envía uploadArgs y registerUploadArgs (reactivos) a Convex en svexUpload y svexValid sin sobrescribir storageId', async () => {
		class MockXhr {
			upload = {
				addEventListener: () => {}
			};
			private listeners = new Map<string, Array<() => void>>();
			status = 200;
			responseText = JSON.stringify({ storageId: 'st_token_file' });
			timeout = 0;

			addEventListener(ev: string, cb: () => void) {
				const arr = this.listeners.get(ev) ?? [];
				arr.push(cb);
				this.listeners.set(ev, arr);
			}
			open() {}
			setRequestHeader() {}
			abort() {
				for (const cb of this.listeners.get('abort') ?? []) cb();
			}
			send() {
				queueMicrotask(() => {
					for (const cb of this.listeners.get('load') ?? []) cb();
				});
			}
		}

		const OriginalXhr = globalThis.XMLHttpRequest;
		globalThis.XMLHttpRequest = MockXhr as unknown as typeof XMLHttpRequest;

		try {
			const genUrlRef = { _type: 'mutation', _name: 'genUrl' } as unknown as SvexUploadMutationRef;
			const registerRef = {
				_type: 'mutation',
				_name: 'register'
			} as unknown as SvexRegisterUploadMutationRef;
			const submitRef = {
				_type: 'mutation',
				_name: 'submit'
			} as unknown as FunctionReference<'mutation'>;

			const mutationCalls: Array<{ ref: unknown; args: unknown }> = [];
			const client = createMockClient((ref, args) => {
				mutationCalls.push({ ref, args });
				if (ref === genUrlRef) {
					return Promise.resolve('https://upload.convex.example/signed');
				}
				return Promise.resolve(null);
			});

			let currentToken = 'tok_v1';
			const uploader = svexUpload(genUrlRef, {
				client,
				uploadArgs: () => ({ registrationId: 'reg_1', accessToken: currentToken }),
				registerUpload: registerRef,
				registerUploadArgs: () => ({
					registrationId: 'reg_1',
					accessToken: currentToken,
					storageId: 'st_spoofed_should_not_override'
				}),
				uploadPurpose: 'payment_receipt',
				sendUploadFilename: true
			});

			const file = new File([new Uint8Array([1, 2, 3])], 'recibo.png', { type: 'image/png' });
			const id = await uploader.send(file);
			expect(id).toBe('st_token_file');
			expect(mutationCalls).toEqual([
				{ ref: genUrlRef, args: { registrationId: 'reg_1', accessToken: 'tok_v1' } },
				{
					ref: registerRef,
					args: {
						registrationId: 'reg_1',
						accessToken: 'tok_v1',
						storageId: 'st_token_file',
						purpose: 'payment_receipt',
						filename: 'recibo.png'
					}
				}
			]);

			// Ahora probar también en svexValid con global config sobrescrito localmente
			mutationCalls.length = 0;
			currentToken = 'tok_v2';
			configureSvexValid({
				uploadArgs: { orgId: 'global_org' },
				registerUploadArgs: { orgId: 'global_org' }
			});

			const schema = v.object({ comprobante: v.file() });
			const ctrl = svexValid(schema, submitRef, {
				client,
				upload: genUrlRef,
				registerUpload: registerRef,
				uploadArgs: () => ({ registrationId: 'reg_2', accessToken: currentToken }),
				registerUploadArgs: () => ({ registrationId: 'reg_2', accessToken: currentToken }),
				initial: { comprobante: file }
			});

			const subRes = await ctrl.submit();
			expect(subRes.ok).toBe(true);
			expect(mutationCalls).toEqual([
				{ ref: genUrlRef, args: { registrationId: 'reg_2', accessToken: 'tok_v2' } },
				{
					ref: registerRef,
					args: {
						registrationId: 'reg_2',
						accessToken: 'tok_v2',
						storageId: 'st_token_file'
					}
				},
				{ ref: submitRef, args: { comprobante: 'st_token_file' } }
			]);
			ctrl.destroy();
		} finally {
			globalThis.XMLHttpRequest = OriginalXhr;
		}
	});
});
