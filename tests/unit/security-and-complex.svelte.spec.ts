import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { FunctionReference } from 'convex/server';
import type { GenericId } from 'convex/values';
import * as v from 'valibot';
import { z } from 'zod';
import {
	configureSvexValid,
	resetSvexValidConfig,
	svexMutation,
	svexUpload,
	svexValid,
	type SvexConvexClient,
	type SvexRegisterUploadMutationRef,
	type SvexUploadAdapter
} from '../../src/lib/index.js';
import {
	svexFail,
	svexMsg,
	svexRegisterUpload,
	svexValid as svexServerValid,
	type SvexUploadGuardMutationCtx
} from '../../src/lib/convex/index.js';
import {
	isSafePreviewUrl,
	isValidUploadUrl,
	readControlValue,
	syncControlValue
} from '../../src/lib/client/dom.js';
import ComplexSecurityHarness from './ComplexSecurityHarness.svelte';
import FullLifecycleE2EHarness from './FullLifecycleE2EHarness.svelte';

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

describe('Seguridad en cliente (XSS en previewUrl, URLs de subida, prototype pollution y archivos stripped)', () => {
	it('bloquea URLs peligrosas en isValidUploadUrl e isSafePreviewUrl', () => {
		expect(isValidUploadUrl('https://api.convex.cloud/upload/abc')).toBe(true);
		expect(isValidUploadUrl('http://localhost:3210/upload')).toBe(true);
		expect(isValidUploadUrl('/api/upload')).toBe(true);

		expect(isValidUploadUrl('javascript:alert(1)')).toBe(false);
		expect(isValidUploadUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
		expect(isValidUploadUrl('//evil.example/upload')).toBe(false);
		expect(isValidUploadUrl('not-a-valid-url')).toBe(false);
		expect(isValidUploadUrl('https://user:pass@evil.example/upload')).toBe(false);
		expect(isValidUploadUrl('https://ok.example/up\r\nX-Hdr: 1')).toBe(false);

		expect(isSafePreviewUrl('https://cdn.example.com/a.png')).toBe(true);
		expect(isSafePreviewUrl('blob:https://app.example.com/123')).toBe(true);
		expect(isSafePreviewUrl('/uploads/a.png')).toBe(true);

		expect(isSafePreviewUrl('javascript:alert(1)')).toBe(false);
		expect(isSafePreviewUrl('JAVASCRIPT:alert(1)')).toBe(false);
		expect(isSafePreviewUrl('vbscript:msgbox(1)')).toBe(false);
		expect(isSafePreviewUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
		expect(isSafePreviewUrl('//evil.example/a.png')).toBe(false);
		expect(isSafePreviewUrl('https://cdn.example.com/a.png\n')).toBe(false);
	});

	it('NUNCA crea blob: previewUrl para image/svg+xml y bloquea javascript: en SvexExistingFile.url', async () => {
		await render(ComplexSecurityHarness, {
			mode: 'auto',
			initialFoto: {
				storageId: 'st_xss',
				name: 'avatar.png',
				url: 'javascript:alert(document.domain)'
			}
		});

		// URL maliciosa en existing file -> saneada a null ('none')
		await expect.element(page.getByTestId('sec-preview')).toHaveTextContent('none');

		// Seleccionar un archivo SVG -> NO genera blob: URL (previene XSS same-origin)
		const svgFile = new File(['<svg onload="alert(1)"></svg>'], 'evil.svg', {
			type: 'image/svg+xml'
		});
		await userEvent.upload(page.getByTestId('sec-foto'), svgFile);
		await expect.element(page.getByTestId('sec-preview')).toHaveTextContent('none');

		// Seleccionar un PNG legítimo -> SÍ genera blob: URL
		const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'ok.png', {
			type: 'image/png'
		});
		await userEvent.upload(page.getByTestId('sec-foto'), pngFile);
		await vi.waitFor(() => {
			expect(page.getByTestId('sec-preview').element().textContent).toMatch(/^blob:/);
		});
	});

	it('bloquea prototype pollution en overrideValues/load/setError y NO sube archivos de campos desconocidos', async () => {
		const uploadedFiles: string[] = [];
		const sentPayloads: unknown[] = [];
		const uploadAdapter: SvexUploadAdapter = vi.fn((file: File) => {
			uploadedFiles.push(file.name);
			return Promise.resolve(`st_${file.name}`);
		});
		const client = createMockClient((_ref, args) => {
			sentPayloads.push(args);
			return Promise.resolve({ ok: true });
		});

		const { component } = await render(ComplexSecurityHarness, {
			mode: 'submit',
			client,
			mutationRef: mockMutationRef,
			uploadAdapter
		});
		const ctrl = (
			component as unknown as {
				getController: () => {
					data: Record<string, unknown>;
					setError: (f: string, m: string) => void;
					load: (r: Record<string, unknown>) => void;
					submit: (ov?: Record<string, unknown>) => Promise<{ ok: boolean }>;
					errors: { all: ReadonlyArray<{ path: string; message: string }> };
				};
			}
		).getController();

		// Intentar contaminar vía setError, load y submit(overrideValues)
		ctrl.setError('__proto__', 'pwn');
		ctrl.setError('constructor.prototype', 'pwn');
		expect(ctrl.errors.all).toEqual([]);

		const evilJson = JSON.parse(
			'{"pass":"123456","confirm":"123456","tags":[],"__proto__":{"pollutedClient":true}}'
		) as Record<string, unknown>;
		ctrl.load(evilJson);
		expect(({} as Record<string, unknown>).pollutedClient).toBeUndefined();

		// Adjuntar un File huérfano en una clave desconocida fuera del schema
		ctrl.data.unknownExtraFile = new File(['secret'], 'leak.png', { type: 'image/png' });

		const submitRes = await ctrl.submit(
			JSON.parse('{"__proto__":{"pollutedOverride":true}}') as Record<string, unknown>
		);
		expect(submitRes.ok).toBe(true);
		expect(({} as Record<string, unknown>).pollutedOverride).toBeUndefined();
		// El archivo desconocido eliminado por el schema JAMÁS se subió ni se envió a Convex
		expect(uploadedFiles).toEqual([]);
		expect(sentPayloads).toEqual([{ pass: '123456', confirm: '123456', tags: [] }]);
	});
});

describe('Casos complejos en navegador (eager reset, cross-field $form, checkbox 1-item array, onSuccess aislado y race guards)', () => {
	it('modo eager revalida tras reset() y sincroniza errores cross-field $form en vivo al corregir', async () => {
		await render(ComplexSecurityHarness, { mode: 'eager' });

		// Al montar en eager, el formulario ya marca inválido
		await expect.element(page.getByTestId('sec-valid')).toHaveTextContent('false');
		await expect.element(page.getByTestId('sec-err-pass')).toHaveTextContent('Mínimo 4');

		// Escribir contraseñas que no coinciden -> aparece error global $form
		await userEvent.fill(page.getByTestId('sec-pass'), 'abcd');
		await userEvent.fill(page.getByTestId('sec-confirm'), 'abce');
		await expect
			.element(page.getByTestId('sec-err-form'))
			.toHaveTextContent('Las contraseñas no coinciden');

		// Corregir confirmación -> error $form desaparece inmediatamente y valid = true
		await userEvent.fill(page.getByTestId('sec-confirm'), 'abcd');
		await expect.element(page.getByTestId('sec-err-form')).not.toBeInTheDocument();
		await expect.element(page.getByTestId('sec-valid')).toHaveTextContent('true');

		// Llamar a reset() en modo eager debe re-evaluar y volver a valid = false (NO quedar en true!)
		await userEvent.click(page.getByTestId('sec-reset'));
		await expect.element(page.getByTestId('sec-valid')).toHaveTextContent('false');
		await expect.element(page.getByTestId('sec-err-pass')).toHaveTextContent('Mínimo 4');
	});

	it('checkbox de 1 solo elemento inicializado como array mantiene tipo string[] al desmarcar y remarcar', async () => {
		await render(ComplexSecurityHarness, { mode: 'auto', initialTags: ['uno'] });

		await expect.element(page.getByTestId('sec-tags-json')).toHaveTextContent('["uno"]');
		await userEvent.click(page.getByTestId('sec-tag-uno'));
		await expect.element(page.getByTestId('sec-tags-json')).toHaveTextContent('[]');
		await userEvent.click(page.getByTestId('sec-tag-uno'));
		await expect.element(page.getByTestId('sec-tags-json')).toHaveTextContent('["uno"]');
	});

	it('un error en onSuccess NO se disfraza de fallo del servidor y doble submit concurrente bloquea duplicados', async () => {
		let resolveMutation!: (val: unknown) => void;
		const mutationSpy = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveMutation = resolve;
				})
		);
		const client: SvexConvexClient = {
			mutation: mutationSpy as unknown as SvexConvexClient['mutation']
		};
		const onErrorSpy = vi.fn();

		const { component } = await render(ComplexSecurityHarness, {
			mode: 'submit',
			client,
			mutationRef: mockMutationRef,
			onSuccessThrow: true,
			onErrorSpy
		});
		const ctrl = (
			component as unknown as {
				getController: () => {
					submit: () => Promise<{ ok: boolean }>;
				};
			}
		).getController();

		await userEvent.fill(page.getByTestId('sec-pass'), 'segura123');
		await userEvent.fill(page.getByTestId('sec-confirm'), 'segura123');

		// Lanzar dos submits concurrentes
		const p1 = ctrl.submit();
		const p2 = ctrl.submit();

		const res2 = await p2;
		expect(res2.ok).toBe(false);
		await vi.waitFor(() => {
			expect(mutationSpy).toHaveBeenCalledTimes(1);
		});

		// Resolver la mutation -> aunque onSuccess lance error, submit devuelve ok: true sin serverError ni onError
		resolveMutation({ saved: true });
		const res1 = await p1;
		expect(res1.ok).toBe(true);
		expect(mutationSpy).toHaveBeenCalledTimes(1);
		expect(onErrorSpy).not.toHaveBeenCalled();
		await expect.element(page.getByTestId('sec-server-error')).toHaveTextContent('none');
		await expect.element(page.getByTestId('sec-pending')).toHaveTextContent('false');
	});

	it('svexMutation.reset() descarta respuestas obsoletas en vuelo (protección anti race condition)', async () => {
		let resolveFirst!: (val: unknown) => void;
		const client = createMockClient(
			() =>
				new Promise((resolve) => {
					resolveFirst = resolve;
				})
		);

		const mut = svexMutation(mockMutationRef, { client });
		const inflight = mut.run({});
		expect(mut.pending).toBe(true);

		// Resetear mientras la petición sigue en vuelo
		mut.reset();
		expect(mut.pending).toBe(false);
		expect(mut.result).toBeUndefined();

		// Al resolverse la respuesta vieja, NO debe sobreescribir `result`
		resolveFirst({ stale: true });
		const ret: unknown = await inflight;
		expect(ret).toBeUndefined();
		expect(mut.result).toBeUndefined();
		expect(mut.pending).toBe(false);
	});

	it('bloquea Infinity en <input type="number"> ("1e999"), field("__proto__") y debounce NaN', async () => {
		// 1. Overflow numérico 1e999 -> Infinity no entra a data (devuelve undefined)
		const numInput = document.createElement('input');
		numInput.type = 'number';
		numInput.value = '1e999';
		expect(readControlValue(numInput, new Set([numInput]))).toBeUndefined();
		numInput.value = '0';
		expect(readControlValue(numInput, new Set([numInput]))).toBe(0);

		// 2. configureSvexValid({ debounce: NaN }) + field('__proto__') no rompen ni contaminan prototipos
		configureSvexValid({ debounce: Number.NaN });
		const { component } = await render(ComplexSecurityHarness, { mode: 'live' });
		const ctrl = (
			component as unknown as {
				getController: () => {
					field: (name: string) => Record<PropertyKey, unknown>;
					dirtyFields: Record<string, boolean>;
					touchedFields: Record<string, boolean>;
				};
			}
		).getController();

		const evilProps = ctrl.field('__proto__');
		expect(evilProps.name).toBe('__proto__');
		expect(Object.prototype.hasOwnProperty.call(ctrl.dirtyFields, '__proto__')).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(ctrl.touchedFields, '__proto__')).toBe(false);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it('svexUpload rechaza storageId maliciosos devueltos por un adaptador o proxy (espacios, CRLF, null-byte o >2048 chars)', async () => {
		const sampleFile = new File(['abc'], 'a.png', { type: 'image/png' });
		const badIds = ['   ', 'st_ok\r\nX:1', 'st_ok\u0000', ' st_leading', 'a'.repeat(2500)];

		for (const badId of badIds) {
			const uploader = svexUpload(() => Promise.resolve(badId));
			await expect(uploader.send(sampleFile)).rejects.toThrow(/storageId válido/i);
		}
	});

	it('campos nombrados como propiedades de Object.prototype (toString/valueOf) no invocan prototipos en fieldValidators ni upload', async () => {
		const protoSchema = v.object({
			toString: v.pipe(v.string(), v.minLength(2)),
			valueOf: v.optional(v.file())
		});
		const protoMutationRef = {
			_type: 'mutation'
		} as unknown as FunctionReference<
			'mutation',
			'public',
			{ toString: string; valueOf?: GenericId<'_storage'> },
			{ ok: boolean }
		>;
		const client = createMockClient(() => Promise.resolve({ ok: true }));
		const ctrl = svexValid(protoSchema, protoMutationRef, {
			client,
			initial: {
				toString: 'hola',
				valueOf: new File(['x'], 'a.png', { type: 'image/png' })
			},
			// Mapas que NO contienen `toString` ni `valueOf`: no deben caer en `Object.prototype.toString/valueOf`
			fieldValidators: {},
			debounceByField: {},
			upload: {}
		});

		const valRes = await ctrl.validate(['toString']);
		expect(valRes.ok).toBe(true);
		expect(ctrl.errors.of('toString')).toBeUndefined();

		// Al intentar subir `valueOf` sin upload configurado, debe fallar por falta de `upload` (NUNCA ejecutar Object.prototype.valueOf)
		const subRes = await ctrl.submit();
		expect(subRes.ok).toBe(false);
		if (!subRes.ok) {
			expect(subRes.error.message).toContain('No se configuró "upload"');
		}
		ctrl.destroy();
	});

	it('errorsProxy respeta hasOwnProperty / Object.assign y syncControlValue bloquea Infinity en <input type="number">', async () => {
		// 1. syncControlValue nunca debe serializar Infinity/-Infinity como value="Infinity"
		const numInput = document.createElement('input');
		numInput.type = 'number';
		syncControlValue(numInput, Number.POSITIVE_INFINITY, new Set([numInput]));
		expect(numInput.value).toBe('');
		syncControlValue(numInput, Number.NEGATIVE_INFINITY, new Set([numInput]));
		expect(numInput.value).toBe('');
		syncControlValue(numInput, 42, new Set([numInput]));
		expect(numInput.value).toBe('42');

		// 2. errorsProxy: hasOwnProperty solo devuelve true para `all`, `of` y campos con error activo
		const schema = v.object({
			pass: v.pipe(v.string(), v.minLength(8, 'Mínimo 8'))
		});
		const client = createMockClient(() => Promise.resolve({ ok: true }));
		const ctrl = svexValid(schema, mockMutationRef, {
			client,
			initial: { pass: '123' }
		});

		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'inexistente')).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'pass')).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'all')).toBe(true);
		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'of')).toBe(true);

		await ctrl.validate(['pass']);

		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'pass')).toBe(true);
		expect(Object.prototype.hasOwnProperty.call(ctrl.errors, 'inexistente')).toBe(false);
		const spread = { ...ctrl.errors } as Record<string, unknown>;
		expect(spread.pass).toBe('Mínimo 8');
		expect(Object.keys(spread).sort()).toEqual(['all', 'of', 'pass']);
		ctrl.destroy();
	});

	it('submit() respeta reset()/destroy() en vuelo sin contaminar estado y beforeSubmit dispara onUploadRollback', async () => {
		const schema = v.object({ titulo: v.pipe(v.string(), v.minLength(2)) });
		let resolveMut!: (val: { ok: boolean }) => void;
		let mutStarted = false;
		const onSuccess = vi.fn();
		const onError = vi.fn();
		const client = createMockClient(
			() =>
				new Promise<{ ok: boolean }>((resolve) => {
					mutStarted = true;
					resolveMut = resolve;
				})
		);

		const ctrl = svexValid(schema, mockMutationRef, {
			client,
			initial: { titulo: 'Hola' },
			onSuccess,
			onError
		});

		const inflight = ctrl.submit();
		await vi.waitFor(() => expect(mutStarted).toBe(true));
		expect(ctrl.pending).toBe(true);

		// Reset durante la mutation en vuelo: pending vuelve a false de inmediato y la respuesta vieja se descarta
		ctrl.reset({ titulo: 'Nuevo' });
		expect(ctrl.pending).toBe(false);
		resolveMut({ ok: true });
		const staleRes = await inflight;
		expect(staleRes.ok).toBe(false);
		expect(ctrl.result).toBeUndefined();
		expect(onSuccess).not.toHaveBeenCalled();
		expect(ctrl.data.titulo).toBe('Nuevo');
		ctrl.destroy();

		// Si beforeSubmit falla tras subir archivos, onUploadRollback debe recibir los IDs subidos
		const fileSchema = v.object({
			perfil: v.object({ avatar: v.file() })
		});
		const rolledBack: string[][] = [];
		const nestedUploadSpy = vi.fn(() => Promise.resolve('st_nested_1'));
		const fileCtrl = svexValid(fileSchema, mockMutationRef, {
			client: createMockClient(() => Promise.resolve({ ok: true })),
			initial: {
				perfil: { avatar: new File(['x'], 'a.png', { type: 'image/png' }) }
			},
			// Adaptador registrado con ruta anidada exacta `'perfil.avatar'`
			upload: { 'perfil.avatar': nestedUploadSpy } as Record<string, SvexUploadAdapter>,
			beforeSubmit: () => {
				throw new Error('Error en beforeSubmit');
			},
			onUploadRollback: (ids) => {
				rolledBack.push(ids);
			}
		});

		const failSub = await fileCtrl.submit();
		expect(failSub.ok).toBe(false);
		expect(nestedUploadSpy).toHaveBeenCalledTimes(1);
		expect(rolledBack).toEqual([['st_nested_1']]);
		fileCtrl.destroy();
	});

	it('resiste ciclos en data sin stack overflow, protege progress/dirtyFields/touchedFields contra Object.prototype y bloquea preview SVG/credenciales', async () => {
		const schema = v.object({
			toString: v.pipe(v.string(), v.minLength(2)),
			foto: v.optional(v.file())
		});
		const client = createMockClient(() => Promise.resolve({ ok: true }));
		const protoMutationRef = {
			_type: 'mutation'
		} as unknown as FunctionReference<
			'mutation',
			'public',
			{ toString: string; foto?: GenericId<'_storage'> },
			{ ok: boolean }
		>;
		const ctrl = svexValid(schema, protoMutationRef, {
			client,
			validateOn: 'auto',
			maxTotalBytes: -10,
			initial: { toString: 'ok' }
		});

		// 1. progress('toString') devuelve progreso en cero (NUNCA Object.prototype.toString)
		const prog = ctrl.progress('toString');
		expect(typeof prog).toBe('object');
		expect(prog.percent).toBe(0);

		// 2. Ciclos en data no provocan RangeError: Maximum call stack size exceeded
		const cyclic = ctrl.data as unknown as Record<string, unknown>;
		cyclic.loop = cyclic;
		const val = await ctrl.validate();
		expect(val.ok).toBe(true);
		expect(() => ctrl.reset({ toString: 'ok' })).not.toThrow();

		// 3. SvexExistingFile con type peligroso (image/svg+xml) o credenciales en URL -> previewUrl: null
		ctrl.data.foto = {
			storageId: 'st_svg',
			type: 'image/svg+xml',
			url: 'https://cdn.example.com/icon.svg'
		};
		expect(ctrl.preview('foto')).toBeNull();

		ctrl.data.foto = {
			storageId: 'st_cred',
			type: 'image/png',
			url: 'https://user:pass@cdn.example.com/a.png'
		};
		expect(ctrl.preview('foto')).toBeNull();
		expect(isSafePreviewUrl('https://user:pass@cdn.example.com/a.png')).toBe(false);
		ctrl.destroy();
	});

	it('svexMutation aisla errores en onSuccess y svexUpload.reset() en vuelo evita sobrescribir uploader.error', async () => {
		// 1. svexMutation: error dentro de onSuccess NO se reporta como error de servidor
		const onErr = vi.fn();
		const mut = svexMutation(mockMutationRef, {
			client: createMockClient(() => Promise.resolve({ ok: true })),
			onSuccess: () => {
				throw new Error('Bug en UI de toast');
			},
			onError: onErr
		});
		const mutRes: unknown = await mut.run({});
		expect(mutRes).toEqual({ ok: true });
		expect(mut.error).toBeNull();
		expect(onErr).not.toHaveBeenCalled();

		// 2. svexUpload.reset() durante subida activa limpia error y evita que el catch de la subida abortada ensucie uploader.error
		let rejectUpload!: (err: Error) => void;
		const uploader = svexUpload(
			() =>
				new Promise<string>((_res, rej) => {
					rejectUpload = rej;
				})
		);
		const f = new File(['abc'], 'a.png', { type: 'image/png' });
		const p = uploader.send(f).catch(() => 'aborted');
		expect(uploader.uploading).toBe(true);
		uploader.reset();
		expect(uploader.uploading).toBe(false);
		expect(uploader.error).toBeNull();
		rejectUpload(new Error('Subida cancelada'));
		await p;
		expect(uploader.error).toBeNull();
	});
});

describe('Simulación completa cliente ↔ servidor en Chromium (<form>, sin <form>, archivos, edición 3->2 y ataques ofensivos)', () => {
	const PNG_BYTES = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
	]);

	function createInMemoryConvexBackend(ownerId = 'user_e2e') {
		const storage = new Map<
			string,
			{ size: number; contentType: string; bytes: Uint8Array; creationTime: number }
		>();
		const guardRows = new Map<string, Record<string, unknown>>();
		const deletedIds: string[] = [];
		let rowSeq = 0;

		const ctx: SvexUploadGuardMutationCtx = {
			auth: { getUserIdentity: () => Promise.resolve({ subject: ownerId }) },
			db: {
				system: {
					get: (_table, id) => {
						const item = storage.get(String(id));
						if (!item) return Promise.resolve(null);
						return Promise.resolve({
							_id: String(id),
							_creationTime: item.creationTime,
							size: item.size,
							contentType: item.contentType
						});
					}
				},
				query: () => ({
					withIndex: (
						_idx: string,
						cb?: (q: { eq: (f: string, val: unknown) => unknown }) => unknown
					) => {
						let filterField = '';
						let filterVal: unknown;
						const qBuilder = {
							eq(field: string, val: unknown) {
								filterField = field;
								filterVal = val;
								return qBuilder;
							}
						};
						cb?.(qBuilder);
						const matched = Array.from(guardRows.values()).filter(
							(r) => !filterField || r[filterField] === filterVal
						);
						return {
							unique: () => Promise.resolve(matched[0] ?? null),
							first: () => Promise.resolve(matched[0] ?? null),
							take: (n: number) => Promise.resolve(matched.slice(0, n))
						};
					}
				}),
				insert: (_table: string, doc: Record<string, unknown>) => {
					const id = `guard_${++rowSeq}`;
					guardRows.set(id, { _id: id, ...doc });
					return Promise.resolve(id);
				},
				patch: (_table: string, id: string, patch: Record<string, unknown>) => {
					const existing = guardRows.get(id);
					if (existing) guardRows.set(id, { ...existing, ...patch });
					return Promise.resolve();
				},
				delete: (_table: string, id: string) => {
					guardRows.delete(id);
					return Promise.resolve();
				}
			},
			storage: {
				get: (id) => {
					const item = storage.get(String(id));
					if (!item) return Promise.resolve(null);
					const copy = new Uint8Array(item.bytes);
					return Promise.resolve(new Blob([copy], { type: item.contentType }));
				},
				delete: (id) => {
					const key = String(id);
					deletedIds.push(key);
					storage.delete(key);
					return Promise.resolve();
				}
			}
		};

		let fileSeq = 0;
		const putFile = (id: string, bytes: Uint8Array, contentType: string) => {
			storage.set(id, { size: bytes.byteLength, contentType, bytes, creationTime: Date.now() });
		};
		const uploadAdapter: SvexUploadAdapter = async (file) => {
			const id = `st_up_${++fileSeq}`;
			const bytes = new Uint8Array(await file.arrayBuffer());
			putFile(id, bytes, file.type || 'application/octet-stream');
			return id;
		};

		return { ctx, storage, guardRows, deletedIds, putFile, uploadAdapter };
	}

	it('con <form> (sin archivos): valida en cliente, pinta múltiples errores de svexFail({ email, slug, $form }) en el DOM y guarda tras corregir', async () => {
		const registroSchema = v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
			email: v.pipe(v.string(), v.trim(), v.email('Correo inválido')),
			slug: v.pipe(v.string(), v.trim(), v.minLength(3, 'Slug mínimo 3')),
			precio: v.pipe(v.number('Precio requerido'), v.minValue(1, 'Mayor a 0'))
		});

		const takenEmails = new Set(['dup@demo.com']);
		const takenSlugs = new Set(['ocupado']);
		const savedRecords: unknown[] = [];

		const client = createMockClient(async (_ref, args) => {
			const data = await svexServerValid(registroSchema, args);
			const errs: Record<string, string> = {};
			if (takenEmails.has(data.email)) errs.email = 'Correo ya registrado';
			if (takenSlugs.has(data.slug)) errs.slug = 'Slug en uso';
			if (Object.keys(errs).length > 0) {
				errs.$form = 'Corrige los campos duplicados';
				svexFail(errs);
			}
			savedRecords.push(data);
			return svexMsg('success', 'Usuario registrado');
		});

		await render(FullLifecycleE2EHarness, {
			schema: registroSchema as never,
			mutationRef: mockMutationRef,
			client,
			useFormTag: true
		});

		// 1. Envío vacío -> cliente muestra errores de Valibot por campo + aria-invalid="true"
		await userEvent.click(page.getByTestId('e2e-submit'));
		await expect
			.element(page.getByTestId('e2e-err-nombre'))
			.toHaveTextContent('Mínimo 3 caracteres');
		await expect.element(page.getByTestId('e2e-nombre')).toHaveAttribute('aria-invalid', 'true');
		expect(savedRecords).toHaveLength(0);

		// 2. Datos válidos en cliente pero duplicados en servidor -> svexFail({ email, slug, $form }) hidrata el DOM
		await userEvent.fill(page.getByTestId('e2e-nombre'), '  Ana Pérez  ');
		await userEvent.fill(page.getByTestId('e2e-email'), 'dup@demo.com');
		await userEvent.fill(page.getByTestId('e2e-slug'), 'ocupado');
		await userEvent.fill(page.getByTestId('e2e-precio'), '25');
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect
			.element(page.getByTestId('e2e-err-email'))
			.toHaveTextContent('Correo ya registrado');
		await expect.element(page.getByTestId('e2e-err-slug')).toHaveTextContent('Slug en uso');
		await expect
			.element(page.getByTestId('e2e-err-form'))
			.toHaveTextContent('Corrige los campos duplicados');
		await expect.element(page.getByTestId('e2e-email')).toHaveAttribute('aria-invalid', 'true');
		await expect.element(page.getByTestId('e2e-slug')).toHaveAttribute('aria-invalid', 'true');

		// 3. Corregir ambos campos y enviar -> guarda saneado y muestra svexMsg
		await userEvent.fill(page.getByTestId('e2e-email'), 'ana@demo.com');
		await userEvent.fill(page.getByTestId('e2e-slug'), 'ana-perez');
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect
			.element(page.getByTestId('e2e-msg'))
			.toHaveTextContent('success:Usuario registrado');
		expect(savedRecords).toEqual([
			{ nombre: 'Ana Pérez', email: 'ana@demo.com', slug: 'ana-perez', precio: 25 }
		]);
	});

	it('sin <form> (controles sueltos) + archivos: bloquea .txt en cliente, frena ataque SVG disfrazado de PNG en servidor borrándolo y confirma PNG reales con callback', async () => {
		const galeriaSchema = v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(2, 'Nombre corto')),
			precio: v.pipe(v.number('Precio inválido'), v.minValue(1, 'Mayor a 0')),
			imagenesIds: v.optional(
				v.pipe(
					v.array(
						v.pipe(
							v.file('Archivo inválido'),
							v.mimeType(['image/png'], 'Solo PNG permitido'),
							v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
						)
					),
					v.maxLength(5, 'Máximo 5 fotos')
				)
			)
		});

		const backend = createInMemoryConvexBackend('user_noform');
		const registerRef = {
			_type: 'mutation',
			_name: 'register'
		} as unknown as SvexRegisterUploadMutationRef;
		const saveRef = {
			_type: 'mutation',
			_name: 'save'
		} as unknown as FunctionReference<'mutation'>;
		const uploadSpy = vi.fn(backend.uploadAdapter);
		const dbInsertSpy = vi.fn();

		const client = createMockClient(async (ref, args) => {
			if (ref === registerRef) {
				await svexRegisterUpload(backend.ctx, args as { storageId: GenericId<'_storage'> });
				return null;
			}
			return await svexServerValid(backend.ctx, galeriaSchema, args, (data) => {
				dbInsertSpy(data);
				return svexMsg('success', 'Guardado sin form');
			});
		});

		await render(FullLifecycleE2EHarness, {
			schema: galeriaSchema as never,
			mutationRef: saveRef,
			client,
			useFormTag: false,
			uploadAdapter: uploadSpy,
			registerUpload: registerRef
		});

		// Verificar que realmente NO hay etiqueta <form>
		expect(document.querySelector('form')).toBeNull();

		await userEvent.fill(page.getByTestId('e2e-nombre'), 'Lámpara');
		await userEvent.fill(page.getByTestId('e2e-precio'), '80');

		// 1. Archivo .txt rechazado en cliente ANTES de subir 1 byte
		const badTxt = new File(['hola'], 'nota.txt', { type: 'text/plain' });
		await userEvent.upload(page.getByTestId('e2e-files'), badTxt);
		await expect.element(page.getByTestId('e2e-err-files')).toHaveTextContent('Solo PNG permitido');
		await userEvent.click(page.getByTestId('e2e-submit'));
		expect(uploadSpy).toHaveBeenCalledTimes(0);

		// 2. Ataque ofensivo: SVG malicioso renombrado a evil.png con Content-Type falsificado image/png
		const spoofedSvg = new File(['<svg onload="alert(1)"></svg>'], 'evil.png', {
			type: 'image/png'
		});
		await userEvent.upload(page.getByTestId('e2e-files'), spoofedSvg);
		await userEvent.click(page.getByTestId('e2e-submit'));

		// El servidor detecta magic bytes reales de SVG, JAMÁS ejecuta dbInsertSpy, borra el archivo y muestra error en DOM
		await expect.element(page.getByTestId('e2e-err-files')).toHaveTextContent('Solo PNG permitido');
		expect(dbInsertSpy).not.toHaveBeenCalled();
		expect(backend.storage.size).toBe(0);
		expect(backend.deletedIds).toEqual(['st_up_1']);

		// 3. Subir 2 PNG reales válidos -> servidor los valida, guarda y marca ambos como claimed
		const ok1 = new File([PNG_BYTES], 'foto1.png', { type: 'image/png' });
		const ok2 = new File([PNG_BYTES], 'foto2.png', { type: 'image/png' });
		await userEvent.upload(page.getByTestId('e2e-files'), [ok1, ok2]);
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect
			.element(page.getByTestId('e2e-msg'))
			.toHaveTextContent('success:Guardado sin form');
		expect(dbInsertSpy).toHaveBeenCalledTimes(1);
		expect(dbInsertSpy).toHaveBeenCalledWith({
			nombre: 'Lámpara',
			precio: 80,
			imagenesIds: ['st_up_2', 'st_up_3']
		});
		expect(backend.storage.has('st_up_2')).toBe(true);
		expect(backend.storage.has('st_up_3')).toBe(true);
		expect(
			Array.from(backend.guardRows.values())
				.filter((r) => r.storageId === 'st_up_2' || r.storageId === 'st_up_3')
				.every((r) => r.status === 'claimed')
		).toBe(true);
	});

	it('edición de registro con 3 archivos existentes (IDs string de BD) en Valibot y Zod v4: quita 1 de 3, borra SOLO el quitado y protege los 3 si falla svexFail', async () => {
		const zodSchema = z.object({
			nombre: z.string().trim().min(3, 'Mínimo 3'),
			precio: z.number('Precio inválido').min(1, 'Mayor a 0'),
			imagenesIds: z
				.array(z.file('Archivo inválido').mime(['image/png'], 'Solo PNG').min(10, 'Muy pequeño'))
				.min(1, 'Al menos 1 foto')
				.max(5, 'Máximo 5 fotos')
		});

		const backend = createInMemoryConvexBackend('user_edit');
		for (const id of ['st_1', 'st_2', 'st_3']) {
			backend.putFile(id, PNG_BYTES, 'image/png');
			await svexRegisterUpload(backend.ctx, { storageId: id as GenericId<'_storage'> });
		}
		// Marcar los 3 archivos iniciales como claimed (estado real en BD)
		await svexServerValid(
			backend.ctx,
			zodSchema,
			{ nombre: 'Camisa', precio: 50, imagenesIds: ['st_1', 'st_2', 'st_3'] },
			() => svexMsg('success', 'Seed')
		);

		let existingInDb = ['st_1', 'st_2', 'st_3'];
		const registerRef = {
			_type: 'mutation',
			_name: 'reg_edit'
		} as unknown as SvexRegisterUploadMutationRef;
		const editRef = {
			_type: 'mutation',
			_name: 'edit'
		} as unknown as FunctionReference<'mutation'>;
		const uploadSpy = vi.fn(backend.uploadAdapter);

		const client = createMockClient(async (ref, args) => {
			if (ref === registerRef) {
				await svexRegisterUpload(backend.ctx, args as { storageId: GenericId<'_storage'> });
				return null;
			}
			return await svexServerValid(
				backend.ctx,
				zodSchema,
				args,
				{ keepExisting: existingInDb as GenericId<'_storage'>[] },
				(data) => {
					if (data.nombre === 'PROHIBIDO') {
						svexFail('nombre', 'Nombre reservado');
					}
					existingInDb = data.imagenesIds.map(String);
					return svexMsg('success', 'Producto actualizado');
				}
			);
		});

		await render(FullLifecycleE2EHarness, {
			schema: zodSchema as never,
			mutationRef: editRef,
			client,
			useFormTag: true,
			uploadAdapter: uploadSpy,
			registerUpload: registerRef,
			// Simula exactamente `initial: () => prodQuery.data` con IDs string directos de Convex
			initial: {
				nombre: 'Camisa',
				precio: 50,
				imagenesIds: ['st_1', 'st_2', 'st_3']
			}
		});

		// Los 3 archivos existentes se listan en UI
		await expect.element(page.getByTestId('e2e-file-name-0')).toHaveTextContent('st_1');
		await expect.element(page.getByTestId('e2e-file-name-1')).toHaveTextContent('st_2');
		await expect.element(page.getByTestId('e2e-file-name-2')).toHaveTextContent('st_3');

		// 1. Quitar el 2º archivo (st_2) -> quedan [st_1, st_3]
		await userEvent.click(page.getByTestId('e2e-file-remove-1'));
		await expect.element(page.getByTestId('e2e-file-name-0')).toHaveTextContent('st_1');
		await expect.element(page.getByTestId('e2e-file-name-1')).toHaveTextContent('st_3');
		await expect.element(page.getByTestId('e2e-file-item-2')).not.toBeInTheDocument();

		// 2. Intentar agregar un archivo nuevo inválido (.txt) -> cliente lo rechaza sin subir nada
		await userEvent.upload(
			page.getByTestId('e2e-files'),
			new File(['bad'], 'malo.txt', { type: 'text/plain' })
		);
		await expect.element(page.getByTestId('e2e-err-files')).toHaveTextContent('Solo PNG');
		// Quitar el archivo inválido (índice 2)
		await userEvent.click(page.getByTestId('e2e-file-remove-2'));
		await expect.element(page.getByTestId('e2e-err-files')).not.toBeInTheDocument();

		// 3. Probar fallo de negocio con archivo nuevo (svexFail) -> borra SOLO el nuevo, conserva st_1, st_2, st_3
		await userEvent.fill(page.getByTestId('e2e-nombre'), 'PROHIBIDO');
		await userEvent.upload(
			page.getByTestId('e2e-files'),
			new File([PNG_BYTES], 'nueva.png', { type: 'image/png' })
		);
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect.element(page.getByTestId('e2e-err-nombre')).toHaveTextContent('Nombre reservado');
		expect(backend.storage.has('st_up_1')).toBe(false); // El archivo nuevo se borró automáticamente
		expect(backend.storage.has('st_1')).toBe(true);
		expect(backend.storage.has('st_2')).toBe(true); // Ninguno de los 3 existentes se tocó al fallar!
		expect(backend.storage.has('st_3')).toBe(true);

		// 4. Quitar nueva.png y guardar con nombre válido -> 0 re-subidas, borra ÚNICAMENTE st_2!
		await userEvent.click(page.getByTestId('e2e-file-remove-2'));
		await userEvent.fill(page.getByTestId('e2e-nombre'), 'Camisa Editada');
		const uploadsBefore = uploadSpy.mock.calls.length;
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect
			.element(page.getByTestId('e2e-msg'))
			.toHaveTextContent('success:Producto actualizado');
		expect(uploadSpy.mock.calls.length).toBe(uploadsBefore); // Cero re-subidas para st_1 y st_3
		expect(existingInDb).toEqual(['st_1', 'st_3']);
		expect(backend.storage.has('st_1')).toBe(true);
		expect(backend.storage.has('st_2')).toBe(false); // Solo st_2 fue eliminado!
		expect(backend.storage.has('st_3')).toBe(true);
		expect(Array.from(backend.guardRows.values()).some((r) => r.storageId === 'st_2')).toBe(false);
	});

	it('edición Valibot con SvexExistingFile sin type/size: conserva 2 de 3, sube 1 nueva PNG y borra únicamente la quitada', async () => {
		const valibotSchema = v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(2, 'Nombre corto')),
			precio: v.pipe(v.number('Precio inválido'), v.minValue(1, 'Mayor a 0')),
			imagenesIds: v.pipe(
				v.array(
					v.pipe(
						v.file('Archivo inválido'),
						v.mimeType(['image/png', 'image/jpeg'], 'Solo PNG o JPG'),
						v.minSize(10, 'Archivo vacío')
					)
				),
				v.minLength(1, 'Mínimo 1 foto'),
				v.maxLength(5, 'Máximo 5 fotos')
			)
		});

		const backend = createInMemoryConvexBackend('user_valibot_edit');
		for (const id of ['st_a', 'st_b', 'st_c']) {
			backend.putFile(id, PNG_BYTES, 'image/png');
			await svexRegisterUpload(backend.ctx, { storageId: id as GenericId<'_storage'> });
		}
		await svexServerValid(
			backend.ctx,
			valibotSchema,
			{ nombre: 'Mochila', precio: 90, imagenesIds: ['st_a', 'st_b', 'st_c'] },
			() => svexMsg('success', 'Seed')
		);

		let savedIds: string[] = ['st_a', 'st_b', 'st_c'];
		const registerRef = {
			_type: 'mutation',
			_name: 'reg_v'
		} as unknown as SvexRegisterUploadMutationRef;
		const editRef = {
			_type: 'mutation',
			_name: 'edit_v'
		} as unknown as FunctionReference<'mutation'>;

		const client = createMockClient(async (ref, args) => {
			if (ref === registerRef) {
				await svexRegisterUpload(backend.ctx, args as { storageId: GenericId<'_storage'> });
				return null;
			}
			return await svexServerValid(
				backend.ctx,
				valibotSchema,
				args,
				{ keepExisting: savedIds as GenericId<'_storage'>[] },
				(data) => {
					savedIds = data.imagenesIds.map(String);
					return svexMsg('success', 'Mochila actualizada');
				}
			);
		});

		await render(FullLifecycleE2EHarness, {
			schema: valibotSchema as never,
			mutationRef: editRef,
			client,
			useFormTag: false,
			uploadAdapter: backend.uploadAdapter,
			registerUpload: registerRef,
			// SvexExistingFile SIN `type` ni `size` (caso real de apps que solo pasan storageId + url)
			initial: {
				nombre: 'Mochila',
				precio: 90,
				imagenesIds: [
					{ storageId: 'st_a', url: 'https://cdn.example.com/a.png' },
					{ storageId: 'st_b', url: 'https://cdn.example.com/b.png' },
					{ storageId: 'st_c', url: 'https://cdn.example.com/c.png' }
				]
			}
		});

		// Quitar st_b (índice 1) y añadir 1 nueva PNG real
		await userEvent.click(page.getByTestId('e2e-file-remove-1'));
		await userEvent.upload(
			page.getByTestId('e2e-files'),
			new File([PNG_BYTES], 'extra.png', { type: 'image/png' })
		);
		await userEvent.click(page.getByTestId('e2e-submit'));

		await expect
			.element(page.getByTestId('e2e-msg'))
			.toHaveTextContent('success:Mochila actualizada');
		expect(savedIds).toEqual(['st_a', 'st_c', 'st_up_1']);
		expect(backend.storage.has('st_a')).toBe(true);
		expect(backend.storage.has('st_b')).toBe(false);
		expect(backend.storage.has('st_c')).toBe(true);
		expect(backend.storage.has('st_up_1')).toBe(true);
		expect(
			Array.from(backend.guardRows.values()).find((r) => r.storageId === 'st_up_1')?.status
		).toBe('claimed');
	});
});
