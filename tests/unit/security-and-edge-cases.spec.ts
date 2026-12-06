import { describe, expect, it, vi } from 'vitest';
import { ConvexError, type GenericId, type Value } from 'convex/values';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as v from 'valibot';
import { z } from 'zod';
import {
	createSvex,
	detectMimeFromBytes,
	extractStandardIssues,
	isDangerousWebMime,
	isSafeInlineImageMime,
	isSvexMessage,
	isSvexValidationError,
	resolveSniffedMime,
	svexCreateUploadGuard,
	svexDeleteFiles,
	svexFail,
	svexFailIssues,
	svexFileResponseHeaders,
	svexMsg,
	svexPurgeOrphanUploads,
	svexRegisterUpload,
	svexSafeValid,
	svexSanitizeDeep,
	svexSanitizeFilename,
	svexSanitizeText,
	svexValid,
	timingSafeEqualSha256,
	type SvexMutationCtx,
	type SvexUploadGuardMutationCtx,
	type SvexUploadRecord
} from '../../src/lib/convex/index.js';
import { cloneContainerValue, parseDotPath, setByPath } from '../../src/lib/shared/path.js';

const asId = (id: string) => id as GenericId<'_storage'>;

const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

type MockFile = {
	size: number;
	contentType?: string;
	creationTime?: number;
	sha256?: string;
	bytes?: Uint8Array;
};

function createGuardedHarness(
	initialFiles: Record<string, MockFile>,
	subject: string | null = 'alice',
	opts?: { deleteShouldFailFor?: Set<string> }
) {
	const rows = new Map<string, SvexUploadRecord>();
	let seq = 0;
	const storage = new Map<string, MockFile>(Object.entries(initialFiles));
	const deletedStorage: string[] = [];

	const ctx: SvexUploadGuardMutationCtx = {
		auth: { getUserIdentity: () => Promise.resolve(subject ? { subject } : null) },
		db: {
			system: {
				get: (_table, id) => {
					const f = storage.get(id);
					if (!f) return Promise.resolve(null);
					return Promise.resolve({
						_id: id,
						size: f.size,
						contentType: f.contentType,
						sha256: f.sha256,
						_creationTime: f.creationTime ?? Date.now()
					});
				}
			},
			query: () => ({
				withIndex: (
					_idx: string,
					rangeFn: (q: {
						eq: (f: string, val: unknown) => unknown;
						lt: (f: string, val: unknown) => unknown;
					}) => unknown
				) => {
					const filters: Array<{ op: 'eq' | 'lt'; field: string; value: unknown }> = [];
					const builder = {
						eq(field: string, value: unknown) {
							filters.push({ op: 'eq', field, value });
							return builder;
						},
						lt(field: string, value: unknown) {
							filters.push({ op: 'lt', field, value });
							return builder;
						}
					};
					rangeFn(builder);
					const match = () =>
						Array.from(rows.values()).filter((r) =>
							filters.every((f) => {
								const val = (r as Record<string, unknown>)[f.field];
								return f.op === 'eq' ? val === f.value : Number(val) < Number(f.value);
							})
						);
					return {
						first: () => Promise.resolve(match()[0] ?? null),
						take: (n: number) => Promise.resolve(match().slice(0, n))
					};
				}
			}),
			insert: (_table: never, value: never) => {
				const id = `row_${++seq}`;
				rows.set(id, { _id: id, ...(value as Omit<SvexUploadRecord, '_id'>) });
				return Promise.resolve(id);
			},
			patch: (_table: never, id: never, value: never) => {
				const prev = rows.get(id);
				if (prev) rows.set(id, { ...prev, ...(value as Partial<SvexUploadRecord>) });
				return Promise.resolve();
			},
			delete: (_table: never, id: never) => {
				rows.delete(id);
				return Promise.resolve();
			}
		},
		storage: {
			delete: (id) => {
				if (opts?.deleteShouldFailFor?.has(id)) {
					return Promise.reject(new Error('Storage temporary error'));
				}
				deletedStorage.push(id);
				storage.delete(id);
				return Promise.resolve();
			},
			get: (id) => {
				const entry = storage.get(id);
				if (!entry) return Promise.resolve(null);
				const bytes = entry.bytes ?? PNG_MAGIC;
				const copy = new Uint8Array(bytes.byteLength);
				copy.set(bytes);
				return Promise.resolve(new Blob([copy], { type: entry.contentType ?? '' }));
			}
		}
	};

	return { ctx, rows, storage, deletedStorage };
}

function encodeUtf16LeWithBom(text: string): Uint8Array {
	const out = new Uint8Array(2 + text.length * 2);
	out[0] = 0xff;
	out[1] = 0xfe;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		out[2 + i * 2] = code & 0xff;
		out[2 + i * 2 + 1] = (code >> 8) & 0xff;
	}
	return out;
}

function encodeUtf16BeWithBom(text: string): Uint8Array {
	const out = new Uint8Array(2 + text.length * 2);
	out[0] = 0xfe;
	out[1] = 0xff;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		out[2 + i * 2] = (code >> 8) & 0xff;
		out[2 + i * 2 + 1] = code & 0xff;
	}
	return out;
}

describe('Casos funcionales de simples a complejos (Valibot v1, Zod v4 y Standard Schema custom)', () => {
	it('valida objetos anidados profundos, arrays de objetos, coerción Zod, uniones File|null y Standard Schema async custom', async () => {
		// 1. Esquema complejo Zod v4 con coerción + superRefine + union(file | null)
		const zodComplejo = z
			.object({
				precio: z.coerce.number().positive(),
				perfil: z.object({
					alias: z.string().trim().min(2),
					avatar: z.union([z.file().mime(['image/png']), z.null()])
				}),
				password: z.string().min(6),
				confirm: z.string()
			})
			.superRefine((val, ctx) => {
				if (val.password !== val.confirm) {
					ctx.addIssue({
						code: 'custom',
						path: ['confirm'],
						message: 'Las contraseñas no coinciden'
					});
				}
			});

		const { ctx } = createGuardedHarness({
			st_av: { size: 1200, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_av') });

		// Auto-detección de File dentro de z.union([z.file(), z.null()]) SIN pasar `options.files`
		const okZod = await svexValid(ctx, zodComplejo, {
			precio: '49.95',
			perfil: { alias: '  Ada  ', avatar: asId('st_av') },
			password: 'secret123',
			confirm: 'secret123'
		});
		expect(okZod.ok).toBe(true);
		if (okZod.ok) {
			expect(okZod.data).toEqual({
				precio: 49.95,
				perfil: { alias: 'Ada', avatar: 'st_av' },
				password: 'secret123',
				confirm: 'secret123'
			});
		}

		// Mismo schema con avatar: null (rama null de la unión)
		const okNull = await svexValid(ctx, zodComplejo, {
			precio: 10,
			perfil: { alias: 'Ada', avatar: null },
			password: 'secret123',
			confirm: 'secret123'
		});
		expect(okNull.ok).toBe(true);

		// 2. Valibot v.union([v.file(), v.null()]) + array de objetos con escape hatch comodín `variantes.*.foto`
		const valibotVariantes = v.object({
			portada: v.union([v.pipe(v.file(), v.mimeType(['image/png'])), v.null()]),
			variantes: v.array(
				v.object({
					color: v.string(),
					foto: v.pipe(v.file(), v.mimeType(['image/png']))
				})
			)
		});
		const { ctx: ctxV } = createGuardedHarness({
			st_p: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_r: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_b: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctxV, { storageId: asId('st_p') });
		await svexRegisterUpload(ctxV, { storageId: asId('st_r') });
		await svexRegisterUpload(ctxV, { storageId: asId('st_b') });

		const okV = await svexValid(
			ctxV,
			valibotVariantes,
			{
				portada: asId('st_p'),
				variantes: [
					{ color: 'rojo', foto: asId('st_r') },
					{ color: 'azul', foto: asId('st_b') }
				]
			},
			{ files: ['variantes.*.foto'] }
		);
		expect(okV.ok).toBe(true);
		if (okV.ok) {
			expect(okV.data.portada).toBe('st_p');
			expect(okV.data.variantes).toEqual([
				{ color: 'rojo', foto: 'st_r' },
				{ color: 'azul', foto: 'st_b' }
			]);
		}

		// 3. Standard Schema v1 personalizado asíncrono (sin Zod ni Valibot)
		const customAsyncSchema: StandardSchemaV1<{ code: string }, { code: string }> = {
			'~standard': {
				version: 1,
				vendor: 'custom',
				async validate(input) {
					await Promise.resolve();
					const rec = input as { code?: unknown };
					if (typeof rec?.code !== 'string' || !/^SVX-\d{3}$/.test(rec.code)) {
						return { issues: [{ path: ['code'], message: 'Formato SVX-000 requerido' }] };
					}
					return { value: { code: rec.code } };
				}
			}
		};

		const customOk = await svexSafeValid(customAsyncSchema, { code: 'SVX-042\u0000' });
		expect(customOk).toEqual({ ok: true, data: { code: 'SVX-042' } });
		const customFail = await svexSafeValid(customAsyncSchema, { code: 'MAL' });
		expect(customFail).toEqual({
			ok: false,
			issues: [{ path: 'code', message: 'Formato SVX-000 requerido' }]
		});
	});
});

describe('Seguridad ofensiva: evasión de magic bytes, polyglots XSS y maxSniffBytes', () => {
	it('bloquea evasiones con byte nulo, UTF-16LE/BE, <svg/onload>, namespaces <a:svg>, XHTML y comentarios >512 B', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. Prefijo de byte nulo \x00<svg>
		const nullPrefixedSvg = new Uint8Array([0x00, ...enc('<svg onload=alert(1)>')]);
		expect(detectMimeFromBytes(nullPrefixedSvg)).toBe('image/svg+xml');

		// 2. UTF-16LE y UTF-16BE con BOM
		expect(detectMimeFromBytes(encodeUtf16LeWithBom('<svg onload="alert(1)"></svg>'))).toBe(
			'image/svg+xml'
		);
		expect(
			detectMimeFromBytes(encodeUtf16BeWithBom('<!DOCTYPE html><script>alert(1)</script>'))
		).toBe('text/html');

		// 3. UTF-16LE sin BOM (<s\0v\0g\0>)
		const bomlessUtf16 = new Uint8Array([
			0x3c, 0x00, 0x73, 0x00, 0x76, 0x00, 0x67, 0x00, 0x3e, 0x00
		]);
		expect(detectMimeFromBytes(bomlessUtf16)).toBe('image/svg+xml');

		// 4. Barra tras etiqueta sin espacio (<svg/onload=...> y <script/src=...>)
		expect(detectMimeFromBytes(enc('<svg/onload=alert(1)>'))).toBe('image/svg+xml');
		expect(detectMimeFromBytes(enc('<script/src=//evil.example/x.js></script>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<img/src=x onerror=alert(1)>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<details open ontoggle=alert(1)>'))).toBe('text/html');

		// 5. SVG con prefijo de namespace XML (<a:svg>) y XHTML con script
		expect(
			detectMimeFromBytes(
				enc(
					'<?xml version="1.0"?><a:svg xmlns:a="http://www.w3.org/2000/svg"><a:script>alert(1)</a:script></a:svg>'
				)
			)
		).toBe('image/svg+xml');
		expect(
			detectMimeFromBytes(
				enc(
					'<?xml version="1.0"?><root xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></root>'
				)
			)
		).toBe('text/html');

		// 6. Relleno con comentario HTML > 512 bytes (dentro de 4096 B) -> detecta SVG exacto
		const paddedSvg = enc(`<!-- ${'A'.repeat(1200)} --><svg onload=alert(1)>`);
		expect(detectMimeFromBytes(paddedSvg)).toBe('image/svg+xml');

		// 7. Comentario HTML gigante sin cerrar (> 4096 B) -> marcado como text/xml peligroso
		const hugeCommentSvg = enc(`<!-- ${'A'.repeat(5000)} --><svg onload=alert(1)>`);
		expect(detectMimeFromBytes(hugeCommentSvg)).toBe('text/xml');
		expect(isDangerousWebMime('text/xml')).toBe(true);
		expect(isDangerousWebMime('application/xml')).toBe(true);
		expect(isDangerousWebMime('application/atom+xml')).toBe(true);
		expect(resolveSniffedMime('text/plain', detectMimeFromBytes(hugeCommentSvg))).toBe('text/xml');

		// 8. Texto legítimo con "<" y ">" y JSON normal NO generan falsos positivos
		expect(detectMimeFromBytes(enc('Hola mundo: 3 < 5 y 10 > 2'))).toBeNull();
		expect(detectMimeFromBytes(enc('{"nombre":"Ana","edad":30}'))).toBeNull();

		// 9. Nuevos formatos binarios reconocidos correctamente
		const bmp = new Uint8Array(26);
		bmp.set([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0x36, 0, 0, 0], 0);
		const gzip = new Uint8Array([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff]);
		const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]);
		const ogg = new TextEncoder().encode('OggS\x00\x02');
		expect(detectMimeFromBytes(bmp)).toBe('image/bmp');
		expect(detectMimeFromBytes(gzip)).toBe('application/gzip');
		expect(detectMimeFromBytes(webm)).toBe('video/webm');
		expect(detectMimeFromBytes(ogg)).toBe('audio/ogg');
	});

	it('bloquea bypass de maxSniffBytes (>8 MB fake PNG): fail-closed y NO cachea declaredMime en detectedMime', async () => {
		const schema10Mb = v.object({
			portada: v.pipe(
				v.file('Archivo inválido'),
				v.mimeType(['image/png'], 'Solo PNG'),
				v.maxSize(12 * 1024 * 1024, 'Máximo 12 MB')
			)
		});

		const fakeLargeSvg = new TextEncoder().encode('<svg onload=alert(1)></svg>');
		const nineMb = 9 * 1024 * 1024;
		const { ctx, rows, deletedStorage } = createGuardedHarness({
			st_big_spoof: {
				size: nineMb,
				contentType: 'image/png',
				bytes: fakeLargeSvg
			}
		});

		// svexRegisterUpload NO debe guardar `detectedMime: 'image/png'` cuando excede maxSniffBytes
		const reg = await svexRegisterUpload(ctx, { storageId: asId('st_big_spoof') });
		expect(reg.detectedMime).toBeUndefined();
		const row = Array.from(rows.values())[0];
		expect(row?.detectedMime).toBeUndefined();

		// svexValid con sniffMime (default true) debe fallar cerrado -> application/octet-stream -> rechazado y borrado
		const res = await svexValid(ctx, schema10Mb, { portada: asId('st_big_spoof') });
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.issues).toEqual([{ path: 'portada', message: 'Solo PNG' }]);
		}
		expect(deletedStorage).toEqual(['st_big_spoof']);
	});
});

describe('Seguridad ofensiva: IDOR, bypass de purpose, doble reclamo, pureza de canDeleteFile y límites NaN', () => {
	const fileSchema = v.object({
		titulo: v.pipe(v.string(), v.minLength(3)),
		archivo: v.pipe(v.file(), v.mimeType(['image/png']))
	});

	it('impide bypass de `purpose` saltándose svexRegisterUpload y aísla borrados por `purpose`', async () => {
		const { ctx, storage, deletedStorage } = createGuardedHarness({
			st_unregistered: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC },
			st_avatar: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_avatar'), purpose: 'avatar' });

		// 1. Archivo NO registrado intentando pasar endpoint con purpose: 'kyc' -> BLOQUEADO
		const unregRes = await svexValid(
			ctx,
			fileSchema,
			{ titulo: 'DNI', archivo: asId('st_unregistered') },
			{ guard: { purpose: 'kyc' } }
		);
		expect(unregRes.ok).toBe(false);
		if (!unregRes.ok) {
			expect(unregRes.error.issues[0]?.message).toBe('No tienes permiso para usar este archivo');
		}
		expect(storage.has('st_unregistered')).toBe(true);

		// 2. Archivo registrado con purpose 'avatar' intentando pasar por 'kyc' -> BLOQUEADO y NO borrado
		const wrongPurposeRes = await svexValid(
			ctx,
			fileSchema,
			{ titulo: 'DNI', archivo: asId('st_avatar') },
			{ guard: { purpose: 'kyc' } }
		);
		expect(wrongPurposeRes.ok).toBe(false);
		expect(deletedStorage).toEqual([]);
		expect(storage.has('st_avatar')).toBe(true);

		// 3. canDeleteFile del guard 'kyc' rechaza borrar pending de 'avatar'
		const kycGuard = svexCreateUploadGuard(ctx, { ownerId: 'alice', purpose: 'kyc' });
		expect(await kycGuard.canDeleteFile('st_avatar', { size: 500, contentType: 'image/png' })).toBe(
			false
		);
	});

	it('bloquea acceso no autenticado a keepExisting de otro dueño y bloquea doble reclamo (replay)', async () => {
		// 1. Alice sube y reclama su archivo
		const {
			ctx: aliceCtx,
			rows,
			storage
		} = createGuardedHarness(
			{ st_alice: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC } },
			'alice'
		);
		await svexRegisterUpload(aliceCtx, { storageId: asId('st_alice'), ownerId: 'alice' });

		const firstClaim = await svexValid(aliceCtx, fileSchema, {
			titulo: 'Doc 1',
			archivo: asId('st_alice')
		});
		expect(firstClaim.ok).toBe(true);
		if (firstClaim.ok) await firstClaim.commit();

		// 2. Replay: incluso la misma Alice NO puede volver a adjuntar st_alice como archivo nuevo en Doc 2
		const replayRes = await svexValid(aliceCtx, fileSchema, {
			titulo: 'Doc 2',
			archivo: asId('st_alice')
		});
		expect(replayRes.ok).toBe(false);
		expect(storage.has('st_alice')).toBe(true);

		// 3. Atacante sin autenticación (subject = null) intenta editar con keepExisting: st_alice -> BLOQUEADO
		const unauthCtx: SvexUploadGuardMutationCtx = {
			...aliceCtx,
			auth: { getUserIdentity: () => Promise.resolve(null) }
		};
		const unauthKeep = await svexValid(
			unauthCtx,
			fileSchema,
			{ titulo: 'Robado', archivo: asId('st_alice') },
			{ keepExisting: asId('st_alice') }
		);
		expect(unauthKeep.ok).toBe(false);
		expect(storage.has('st_alice')).toBe(true);
		expect(rows.size).toBe(1);
	});

	it('canDeleteFile es 100 % puro: no borra fila en svex_upload_guard si delete vetoa o storage.delete falla', async () => {
		const { ctx, rows, storage } = createGuardedHarness(
			{
				st_veto: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC },
				st_err: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice',
			{ deleteShouldFailFor: new Set(['st_err']) }
		);
		await svexRegisterUpload(ctx, { storageId: asId('st_veto') });
		await svexRegisterUpload(ctx, { storageId: asId('st_err') });

		// Caso A: hook custom canDeleteFile devuelve false -> ni _storage ni svex_upload_guard se borran
		const resVeto = await svexValid(
			ctx,
			fileSchema,
			{ titulo: 'x', archivo: asId('st_veto') },
			{ guard: true, canDeleteFile: () => false }
		);
		expect(resVeto.ok).toBe(false);
		expect(storage.has('st_veto')).toBe(true);
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_veto')).toBe(true);

		// Caso B: ctx.storage.delete rechaza por error de red -> la fila queda en svex_upload_guard para el cron
		const resErr = await svexValid(ctx, fileSchema, { titulo: 'x', archivo: asId('st_err') });
		expect(resErr.ok).toBe(false);
		expect(storage.has('st_err')).toBe(true);
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_err')).toBe(true);
	});

	it('res.fail() tras res.commit() NO borra archivos confirmados y límites NaN/negativos son acotados', async () => {
		const { ctx, storage, deletedStorage } = createGuardedHarness({
			st_ok: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		const res = await svexValid(
			ctx,
			fileSchema,
			{ titulo: 'Confirmado', archivo: asId('st_ok') },
			{ guard: false, maxFiles: Number.NaN, maxIssues: -10, maxSniffBytes: Number.NaN }
		);
		expect(res.ok).toBe(true);
		if (res.ok) {
			await res.commit();
			await res.fail('titulo', 'Demasiado tarde');
		}
		expect(deletedStorage).toEqual([]);
		expect(storage.has('st_ok')).toBe(true);

		// svexPurgeOrphanUploads con NaN/negativos no rompe .take()
		const purge = await svexPurgeOrphanUploads(ctx, {
			batchSize: Number.NaN,
			olderThanMs: -500
		});
		expect(purge.purgedCount).toBe(0);
	});

	it('rechaza tamper de metadatos entre registro y validación (size/sha256 modificados)', async () => {
		const { ctx, storage } = createGuardedHarness({
			st_tamper: {
				size: 500,
				contentType: 'image/png',
				sha256: 'a'.repeat(64),
				bytes: PNG_MAGIC
			}
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_tamper') });

		// Simular discrepancia de tamaño en _storage
		storage.set('st_tamper', {
			size: 9999,
			contentType: 'image/png',
			sha256: 'b'.repeat(64),
			bytes: PNG_MAGIC
		});

		const res = await svexValid(ctx, fileSchema, {
			titulo: 'Tamper',
			archivo: asId('st_tamper')
		});
		expect(res.ok).toBe(false);
		expect(storage.has('st_tamper')).toBe(true);
	});
});

describe('Seguridad ofensiva: sanitización profunda, DoS por ciclos/DAG, prototype pollution y cabeceras HTTP', () => {
	it('neutraliza bypasses de nombres de archivo (dir/ .., dispositivos Windows, puntos finales) y controles C1', () => {
		expect(svexSanitizeFilename('dir/ ..')).toBe('archivo');
		expect(svexSanitizeFilename('a/   ..   ')).toBe('archivo');
		expect(svexSanitizeFilename('CON.png')).toBe('_CON.png');
		expect(svexSanitizeFilename('nul')).toBe('_nul');
		expect(svexSanitizeFilename('LPT1.txt')).toBe('_LPT1.txt');
		expect(svexSanitizeFilename('foto.png...')).toBe('foto.png');
		expect(svexSanitizeFilename('bad<name>:|?*.png')).toBe('badname.png');

		// C1 ANSI CSI escape injection (\u009b31m) eliminado pero acentos/emojis intactos
		expect(svexSanitizeText('Alerta \u009b31mROJO\u009b0m 🚀 café\nOk')).toBe(
			'Alerta 31mROJO0m 🚀 café\nOk'
		);
	});

	it('resiste strings anidados >32 niveles (no contrabandea null-bytes), referencias circulares y DAG exponencial', () => {
		// 1. Profundidad 36: no permite contrabandear strings sin sanear ni __proto__ más allá de MAX_PATH_DEPTH
		let deep: Record<string, unknown> = { leaf: 'x\u0000\u202Ey' };
		for (let i = 0; i < 36; i++) {
			deep = { next: deep };
		}
		const sanitizedDeep = svexSanitizeDeep(deep);
		const serialized = JSON.stringify(sanitizedDeep);
		expect(serialized).not.toContain('\u0000');
		expect(serialized).not.toContain('\u202E');

		// 2. Referencia circular directa
		const cyclic: Record<string, unknown> = { name: 'ciclo\u0000' };
		cyclic.self = cyclic;
		const safeCyclic = svexSanitizeDeep(cyclic);
		expect(safeCyclic.name).toBe('ciclo');
		expect(safeCyclic.self).toEqual({});

		const clonedCyclic = cloneContainerValue(cyclic);
		expect(clonedCyclic.self).toEqual({});

		// 3. Grafo DAG exponencial (2^26 caminos si no hubiera presupuesto de nodos)
		let dag: Record<string, unknown> = { v: 'ok\u0000' };
		for (let i = 0; i < 26; i++) {
			dag = { a: dag, b: dag };
		}
		const started = Date.now();
		const sanitizedDag = svexSanitizeDeep(dag);
		const clonedDag = cloneContainerValue(dag);
		expect(Date.now() - started).toBeLessThan(1500);
		expect(sanitizedDag).toBeDefined();
		expect(clonedDag).toBeDefined();
	});

	it('bloquea mutación sobre instancias no planas (Date/File/RegExp) y paths maliciosos en protocolo', () => {
		const date = new Date();
		const root: Record<string, unknown> = { fecha: date };
		// setByPath reemplaza el contenedor intermedio no plano en lugar de mutar `date`
		expect(setByPath(root, ['fecha', 'injected'], 'evil')).toBe(true);
		expect((date as unknown as Record<string, unknown>).injected).toBeUndefined();

		// Protocolo rechaza paths con __proto__ / constructor y meta no plano
		expect(
			isSvexValidationError({
				__svex: 'validation',
				issues: [{ path: '__proto__.polluted', message: 'boom' }]
			})
		).toBe(false);
		expect(
			isSvexValidationError({
				__svex: 'validation',
				issues: [{ path: 'a.constructor.b', message: 'boom' }]
			})
		).toBe(false);
		expect(
			isSvexMessage({
				__svex: 'message',
				type: 'info',
				text: 'ok',
				meta: new Date()
			})
		).toBe(false);
	});

	it('svexFileResponseHeaders bloquea CRLF en Cache-Control, XML/CSS peligrosos y codifica RFC 5987 completo', () => {
		const xmlHeaders = svexFileResponseHeaders('application/xml', "doc (1) *'test'.xml", {
			inline: true,
			cacheControl: 'public, max-age=60\r\nSet-Cookie: pwn=1'
		});
		expect(xmlHeaders['Content-Type']).toBe('application/octet-stream');
		expect(xmlHeaders['Content-Disposition']).toMatch(/^attachment;/);
		expect(xmlHeaders['Content-Disposition']).toContain('filename="doc (1) test.xml"');
		expect(xmlHeaders['Content-Disposition']).toContain(
			"filename*=UTF-8''doc%20%281%29%20test.xml"
		);
		expect(xmlHeaders['Cache-Control']).not.toMatch(/[\r\n]/);
		expect(xmlHeaders['Cache-Control']).toBe('public, max-age=60Set-Cookie: pwn=1');

		const cssHeaders = svexFileResponseHeaders('text/css', 'styles.css', { inline: true });
		expect(cssHeaders['Content-Type']).toBe('application/octet-stream');
		expect(cssHeaders['Content-Disposition']).toMatch(/^attachment;/);
	});

	it('svexValid sin archivos lanza ConvexError tipado ante prototype pollution en JSON deserializado', async () => {
		const schema = v.object({
			nombre: v.pipe(v.string(), v.minLength(2))
		});
		const malicious = JSON.parse('{"nombre":"Ana\\u0000","__proto__":{"isAdmin":true}}') as unknown;
		const clean = await svexValid(schema, malicious);
		expect(clean).toEqual({ nombre: 'Ana' });
		expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();

		const bad = JSON.parse('{"nombre":"A","__proto__":{"isAdmin":true}}') as unknown;
		await expect(svexValid(schema, bad)).rejects.toThrow(ConvexError);
		expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();

		// Asegurar que `ctx` sin `storage.get` sigue funcionando en entornos mock mínimos
		const minimalCtx: SvexMutationCtx = {
			db: {
				system: {
					get: vi.fn(() => Promise.resolve({ _id: 's1', size: 100, contentType: 'image/png' }))
				}
			},
			storage: { delete: vi.fn(() => Promise.resolve()) }
		};
		const res = await svexValid(
			minimalCtx,
			v.object({ f: v.pipe(v.file(), v.mimeType(['image/png'])) }),
			{ f: asId('s1') },
			{ guard: false }
		);
		expect(res.ok).toBe(true);
	});
});

describe('Segunda ronda red-team: secuestro retroactivo, fugas de huérfanos mixtos, HTML evasivo, ReDoS y mass assignment', () => {
	it('bloquea secuestro retroactivo de archivos históricos externos en svexRegisterUpload y sanea `purpose` gigante', async () => {
		const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
		const { ctx, rows, storage } = createGuardedHarness(
			{
				st_old_invoice: {
					size: 500,
					contentType: 'application/pdf',
					creationTime: twoHoursAgo,
					bytes: new TextEncoder().encode('%PDF-1.7\n')
				},
				st_fresh: {
					size: 500,
					contentType: 'image/png',
					creationTime: Date.now(),
					bytes: PNG_MAGIC
				}
			},
			'bob'
		);

		// Bob intenta registrar una factura externa subida hace 2 horas para apropiársela o borrarla -> RECHAZADO
		await expect(
			svexRegisterUpload(ctx, { storageId: asId('st_old_invoice'), ownerId: 'bob' })
		).rejects.toThrow(/expiró antes de ser registrado/i);
		expect(rows.size).toBe(0);
		expect(storage.has('st_old_invoice')).toBe(true);

		// `purpose` gigante con bytes nulos / CRLF / BiDi queda saneado y acotado a 128 caracteres
		await svexRegisterUpload(ctx, {
			storageId: asId('st_fresh'),
			purpose: `kyc\u0000\r\n\u202E_${'A'.repeat(400)}`
		});
		const row = Array.from(rows.values())[0];
		expect(row?.purpose?.length).toBe(128);
		expect(row?.purpose).not.toContain('\u0000');
		expect(row?.purpose).not.toMatch(/[\r\n\u202E]/);
	});

	it('bloquea evasiones HTML avanzadas (<meta refresh>, <a href=javascript:>, >1000 espacios antes de onerror, UTF-32) sin ReDoS', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		expect(
			detectMimeFromBytes(enc('<meta http-equiv="refresh" content="0;url=javascript:alert(1)">'))
		).toBe('text/html');
		expect(
			detectMimeFromBytes(
				enc('Texto previo <meta http-equiv="refresh" content="0;url=javascript:alert(1)">')
			)
		).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="javascript:alert(1)">click</a>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="vbscript:msgbox(1)">x</a>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<base href="https://evil.example/">'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<link rel="import" href="//evil.example/x.html">'))).toBe(
			'text/html'
		);

		// Relleno de 1000 espacios entre `<img` y `onerror=alert(1)` -> detectado sin ReDoS
		const paddedOnError = enc(`<img src="x"${' '.repeat(1000)}onerror=alert(1)>`);
		const t0 = Date.now();
		expect(detectMimeFromBytes(paddedOnError)).toBe('text/html');
		expect(Date.now() - t0).toBeLessThan(50);

		// Entrada adversarial para probar ausencia de backtracking ReDoS y falsos positivos
		const redosProbe = enc('<a ' + 'a '.repeat(1500));
		const t1 = Date.now();
		expect(detectMimeFromBytes(redosProbe)).toBeNull();
		expect(Date.now() - t1).toBeLessThan(50);

		// UTF-32BE BOM (00 00 FE FF) + `<svg>`
		const utf32BeSvg = new Uint8Array([
			0x00, 0x00, 0xfe, 0xff, 0, 0, 0, 0x3c, 0, 0, 0, 0x73, 0, 0, 0, 0x76, 0, 0, 0, 0x67, 0, 0, 0,
			0x3e
		]);
		expect(detectMimeFromBytes(utf32BeSvg)).toBe('image/svg+xml');
	});

	it('Zod v4 z.array(z.file()).max(2): limpia archivos reales aunque el array mezcle "" o números, y acota DoS de 50 000 elementos', async () => {
		const zodArraySchema = z.object({
			imagenesIds: z.array(z.file().mime(['image/png'])).max(2, 'Máximo 2')
		});

		const { ctx, deletedStorage, storage } = createGuardedHarness({
			st_1: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_2: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_1') });
		await svexRegisterUpload(ctx, { storageId: asId('st_2') });

		// Mezcla de 2 storageIds válidos + "" (excede max(2)) -> DEBE limpiar st_1 y st_2 (0 huérfanos)
		const mixedRes = await svexValid(ctx, zodArraySchema, {
			imagenesIds: [asId('st_1'), asId('st_2'), '']
		});
		expect(mixedRes.ok).toBe(false);
		expect(deletedStorage.sort()).toEqual(['st_1', 'st_2']);
		expect(storage.size).toBe(0);

		// DoS con array de 50 000 elementos -> corta inmediatamente en maxFiles sin colgarse
		const started = Date.now();
		const hugeRes = await svexValid(
			ctx,
			zodArraySchema,
			{ imagenesIds: Array.from({ length: 50_000 }, () => 'st_fake') },
			{ maxFiles: 10 }
		);
		expect(hugeRes.ok).toBe(false);
		expect(Date.now() - started).toBeLessThan(300);
	});

	it('previene mass assignment (strip y strictObject + limpieza), normaliza paths prohibidos en svexFail* y valida base64 estricto en SHA-256', async () => {
		// 1. Mass assignment stripped en v.object / z.object
		const cleanV = await svexValid(v.object({ nombre: v.string() }), {
			nombre: 'Ana',
			isAdmin: true,
			role: 'superadmin'
		});
		expect(cleanV).toEqual({ nombre: 'Ana' });
		expect('isAdmin' in cleanV).toBe(false);

		// 2. strictObject con archivo + campo malicioso extra -> rechaza Y borra el archivo subido
		const strictSchema = v.strictObject({
			nombre: v.string(),
			foto: v.pipe(v.file(), v.mimeType(['image/png']))
		});
		const { ctx, deletedStorage } = createGuardedHarness({
			st_strict: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_strict') });
		const strictRes = await svexValid(ctx, strictSchema, {
			nombre: 'Ana',
			foto: asId('st_strict'),
			isAdmin: true
		});
		expect(strictRes.ok).toBe(false);
		expect(deletedStorage).toEqual(['st_strict']);

		// 3. svexFail / svexFailIssues / res.fail normalizan paths __proto__ / constructor a $form
		try {
			svexFail('__proto__', 'bloqueado');
		} catch (err) {
			expect(err).toBeInstanceOf(ConvexError);
			expect(isSvexValidationError((err as ConvexError<Value>).data)).toBe(true);
			expect((err as ConvexError<{ issues: Array<{ path: string }> }>).data.issues[0]?.path).toBe(
				'$form'
			);
		}
		try {
			svexFailIssues([{ path: 'a.constructor.b', message: 'malo' }]);
		} catch (err) {
			expect(isSvexValidationError((err as ConvexError<Value>).data)).toBe(true);
		}

		const okForFail = await svexValid(ctx, v.object({ nombre: v.string() }), { nombre: 'ok' });
		expect(okForFail.ok).toBe(true);
		if (okForFail.ok) {
			const payload = await okForFail.fail('__proto__.x', 'rechazado');
			expect(isSvexValidationError(payload)).toBe(true);
			expect(payload.issues[0]?.path).toBe('$form');
		}

		// 4. Base64 malformado en timingSafeEqualSha256 y args null en svexValid(ctx, ...)
		expect(timingSafeEqualSha256(`${'A'.repeat(44)}====`, `${'A'.repeat(44)}====`)).toBe(false);
		const nullArgsRes = await svexValid(ctx, v.object({ nombre: v.string() }), null);
		expect(nullArgsRes.ok).toBe(false);
	});
});

describe('Tercera ronda red-team: diferenciales de parser HTML, borrado cruzado en commit(), bypass expectedSha256, DoS en comodines y NFKC fullwidth', () => {
	it('bloquea bypasses de parser HTML5: `>` dentro de comillas, entidades decimales/hex, tabs en esquema y data:text/html', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. `>` dentro de atributo entre comillas (`<img title=">" onerror="alert(1)">`)
		expect(detectMimeFromBytes(enc('<img title=">" onerror="alert(1)">'))).toBe('text/html');
		expect(detectMimeFromBytes(enc("<img title='>' onmouseover='alert(1)'>"))).toBe('text/html');

		// 2. Entidades HTML decimales, hexadecimales y con nombre dentro de href/formaction
		expect(
			detectMimeFromBytes(
				enc('<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(1)">x</a>')
			)
		).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="java&#x09;script:alert(1)">x</a>'))).toBe('text/html');
		expect(
			detectMimeFromBytes(enc('<button formaction="javascript&colon;alert(1)">ok</button>'))
		).toBe('text/html');

		// 3. Tabulación / salto de línea crudo dentro del esquema `java\tscript:` y `data:text/html`
		expect(detectMimeFromBytes(enc('<a href="java\tscript:alert(1)">x</a>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="java\nscript:alert(1)">x</a>'))).toBe('text/html');
		expect(
			detectMimeFromBytes(
				enc('<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>')
			)
		).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="data:image/svg+xml;base64,PHN2Zy8+">x</a>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<a href="data:image/svg+xml,<svg/>">x</a>'))).toBe(
			'image/svg+xml'
		);

		// 4. Texto plano / enlace https normal NO dispara falso positivo
		expect(detectMimeFromBytes(enc('<a href="https://example.com/docs?q=1">Docs</a>'))).toBeNull();
	});

	it('impide que un atacante o usuario no autenticado borre keepExisting ajenos al vaciar archivos (`imagenesIds: []`) o reemplazarlos en commit()', async () => {
		const editSchema = v.object({
			nombre: v.pipe(v.string(), v.minLength(2)),
			imagenesIds: v.optional(v.array(v.pipe(v.file(), v.mimeType(['image/png']))))
		});

		const { ctx: aliceCtx, storage } = createGuardedHarness(
			{
				st_alice: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC },
				st_bob: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice'
		);
		await svexRegisterUpload(aliceCtx, { storageId: asId('st_alice'), ownerId: 'alice' });
		const init = await svexValid(aliceCtx, editSchema, {
			nombre: 'Original',
			imagenesIds: [asId('st_alice')]
		});
		expect(init.ok).toBe(true);
		if (init.ok) await init.commit();

		// Caso A: Bob intenta vaciar `imagenesIds: []` con `keepExisting: [st_alice]` -> commit() NO borra st_alice
		const bobCtx: SvexUploadGuardMutationCtx = {
			...aliceCtx,
			auth: { getUserIdentity: () => Promise.resolve({ subject: 'bob' }) }
		};
		const clearAttack = await svexValid(
			bobCtx,
			editSchema,
			{ nombre: 'Vaciado', imagenesIds: [] },
			{ keepExisting: [asId('st_alice')] }
		);
		expect(clearAttack.ok).toBe(true);
		if (clearAttack.ok) await clearAttack.commit();
		expect(storage.has('st_alice')).toBe(true);

		// Caso B: Bob reemplaza `st_alice` por `st_bob` con `keepExisting: [st_alice]` -> commit() NO borra st_alice
		await svexRegisterUpload(bobCtx, { storageId: asId('st_bob'), ownerId: 'bob' });
		const replaceAttack = await svexValid(
			bobCtx,
			editSchema,
			{ nombre: 'Reemplazo', imagenesIds: [asId('st_bob')] },
			{ keepExisting: [asId('st_alice')] }
		);
		expect(replaceAttack.ok).toBe(true);
		if (replaceAttack.ok) await replaceAttack.commit();
		expect(storage.has('st_alice')).toBe(true);

		// Caso C: Alice (dueña legítima) sí puede vaciar y borrar su propio archivo `st_alice`
		const legitClear = await svexValid(
			aliceCtx,
			editSchema,
			{ nombre: 'Sin fotos', imagenesIds: [] },
			{ keepExisting: [asId('st_alice')] }
		);
		expect(legitClear.ok).toBe(true);
		if (legitClear.ok) await legitClear.commit();
		expect(storage.has('st_alice')).toBe(false);
	});

	it('bloquea bypass de expectedSha256 omitiendo un nuevo archivo o enviando `{}` (pero respeta keepExisting sin hash)', async () => {
		const multiSchema = v.object({
			imagenesIds: v.array(v.pipe(v.file(), v.mimeType(['image/png'])))
		});
		const h1 = 'a'.repeat(64);
		const h2 = 'b'.repeat(64);
		const { ctx, deletedStorage } = createGuardedHarness({
			st_old: { size: 400, contentType: 'image/png', sha256: h1, bytes: PNG_MAGIC },
			st_new1: { size: 400, contentType: 'image/png', sha256: h1, bytes: PNG_MAGIC },
			st_new2: { size: 400, contentType: 'image/png', sha256: h2, bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_old') });
		await svexRegisterUpload(ctx, { storageId: asId('st_new1') });
		await svexRegisterUpload(ctx, { storageId: asId('st_new2') });

		// 1. Atacante envía `expectedSha256: {}` o solo el hash de st_new1 omitiendo st_new2 -> BLOQUEADO y borrados
		const partialBypass = await svexValid(
			ctx,
			multiSchema,
			{ imagenesIds: [asId('st_new1'), asId('st_new2')] },
			{ expectedSha256: { st_new1: h1 } }
		);
		expect(partialBypass.ok).toBe(false);
		if (!partialBypass.ok) {
			expect(partialBypass.error.issues).toEqual([
				{ path: 'imagenesIds.1', message: 'La integridad del archivo (SHA-256) no coincide' }
			]);
		}
		expect(deletedStorage.sort()).toEqual(['st_new1', 'st_new2']);

		// 2. Edición legítima: keepExisting (st_old) NO exige hash si solo se manda el hash del archivo nuevo
		const { ctx: ctxEdit } = createGuardedHarness({
			st_old: { size: 400, contentType: 'image/png', sha256: h1, bytes: PNG_MAGIC },
			st_added: { size: 400, contentType: 'image/png', sha256: h2, bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctxEdit, { storageId: asId('st_old') });
		await svexRegisterUpload(ctxEdit, { storageId: asId('st_added') });
		const editOk = await svexValid(
			ctxEdit,
			multiSchema,
			{ imagenesIds: [asId('st_old'), asId('st_added')] },
			{ keepExisting: [asId('st_old')], expectedSha256: { st_added: h2 } }
		);
		expect(editOk.ok).toBe(true);
	});

	it('acota DoS en comodines `options.files` (variantes.*.foto) y neutraliza traversal fullwidth NFKC + caracteres invisibles en filenames', async () => {
		// 1. Traversal Unicode fullwidth (．．／) y caracteres invisibles zero-width (\u200B / \uFEFF)
		expect(svexSanitizeFilename('..\uFF0F..\uFF0Fetc\uFF0Fpasswd')).toBe('passwd');
		expect(svexSanitizeFilename('\uFF0E\uFF0E\uFF3C\uFF0E\uFF0E')).toBe('archivo');
		expect(svexSanitizeFilename('CON\u200B.png')).toBe('_CON.png');
		expect(svexSanitizeFilename('doc\uFEFF\u200D.pdf')).toBe('doc.pdf');

		// 2. DoS con 50 000 elementos bajo `options.files: ['variantes.*.foto']` -> corta en maxFiles sin colgarse
		const { ctx } = createGuardedHarness({});
		const schema = v.object({
			variantes: v.array(v.object({ foto: v.file() }))
		});
		const hugePayload = { variantes: Array.from({ length: 50_000 }, () => ({ foto: 'st_x' })) };
		const started = Date.now();
		const res = await svexValid(ctx, schema, hugePayload, {
			files: ['variantes.*.foto'],
			maxFiles: 10
		});
		expect(res.ok).toBe(false);
		expect(Date.now() - started).toBeLessThan(100);
	});
});

describe('Cuarta ronda red-team final: inundación de comentarios, polyglots de cabecera, ByteString headers, objetos exóticos y fuzzing', () => {
	it('bloquea inundación de 65+ comentarios `<!---->` antes de phishing HTML y polyglots `%PDF-<script>`, JPEG/ICO falsos', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. 65 comentarios `<!---->` (455 B) antes de un formulario HTML de phishing sin JS
		const commentFloodHtml = enc(
			`${'<!---->'.repeat(65)}<html><body><form action="https://evil.example"><input name="p"></form></body></html>`
		);
		expect(detectMimeFromBytes(commentFloodHtml)).toBe('text/html');

		// 2. Polyglots de cabecera corta (antes engañaban a PDF / JPEG / ICO)
		expect(detectMimeFromBytes(enc('%PDF-<script>alert(1)</script>'))).toBe('text/html');
		const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, ...enc('<script>alert(1)</script>')]);
		expect(detectMimeFromBytes(fakeJpeg)).toBe('text/html');
		const fakeIcoSvg = new Uint8Array([0x00, 0x00, 0x01, 0x00, ...enc('<svg onload=alert(1)>')]);
		expect(detectMimeFromBytes(fakeIcoSvg)).toBe('image/svg+xml');

		// 3. ICO válido (22 bytes, imageCount=1) sí es reconocido
		const validIco = new Uint8Array(22);
		validIco.set([0x00, 0x00, 0x01, 0x00, 0x01, 0x00], 0);
		expect(detectMimeFromBytes(validIco)).toBe('image/x-icon');
	});

	it('protege archivos externos no registrados en keepExisting bajo guard estricto y produce cabeceras HTTP válidas para `new Headers()`', async () => {
		const { ctx, storage } = createGuardedHarness({
			st_external: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		const editSchema = v.object({
			nombre: v.string(),
			imagenesIds: v.optional(v.array(v.file()))
		});

		const res = await svexValid(
			ctx,
			editSchema,
			{ nombre: 'Vaciar', imagenesIds: [] },
			{ guard: { requireRegistered: true }, keepExisting: [asId('st_external')] }
		);
		expect(res.ok).toBe(true);
		if (res.ok) await res.commit();
		expect(storage.has('st_external')).toBe(true);

		// Cabecera con emoji / \u2028 / CRLF NO rompe `new Headers()` (RFC 9110 ByteString)
		const hdrs = svexFileResponseHeaders('image/png', 'foto🚀\r\n"x.png', {
			inline: true,
			cacheControl: 'private, max-age=60 🚀\u2028\r\nSet-Cookie: a=1'
		});
		expect(() => new Headers(hdrs)).not.toThrow();
		expect(hdrs['Cache-Control']).toBe('private, max-age=60 Set-Cookie: a=1');
	});

	it('resiste objetos JS exóticos (null-proto, Object.freeze, fake toString/valueOf, Symbols) y fuzzing determinista de 200 vectores', async () => {
		const schema = v.object({
			nombre: v.pipe(v.string(), v.minLength(2)),
			nested: v.optional(v.object({ tag: v.string() }))
		});

		// 1. Object.create(null) + Object.freeze + Symbol keys
		const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
			nombre: 'Ana\u0000\u202E',
			nested: Object.freeze({ tag: 'ok\u009b31m' }),
			[Symbol('secret')]: 'ignored'
		});
		Object.freeze(nullProto);
		const out = await svexValid(schema, nullProto);
		expect(out).toEqual({ nombre: 'Ana', nested: { tag: 'ok31m' } });

		// 2. Objeto hostil con toString/valueOf fingiendo ser string -> rechazado
		const hostileObj = {
			nombre: {
				toString: () => 'hacked',
				valueOf: () => 'hacked'
			}
		};
		const hostileRes = await svexSafeValid(schema, hostileObj);
		expect(hostileRes.ok).toBe(false);

		// 3. Fuzzing determinista sobre sanitizadores, detector MIME y headers HTTP (0 crashes, 0 invariantes rotos)
		const alphabet = [
			'\u0000',
			'\r',
			'\n',
			'\t',
			'\u202E',
			'\u200B',
			'\uFEFF',
			'\uFF0F',
			'\uFF0E',
			'/',
			'\\',
			'.',
			'"',
			"'",
			'<',
			'>',
			'&',
			';',
			'*',
			'?',
			'a',
			'CON',
			'svg',
			'🚀'
		];
		let seed = 0x5eed1234;
		const nextRand = () => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return seed;
		};

		for (let i = 0; i < 200; i++) {
			let s = '';
			const count = (nextRand() % 24) + 1;
			for (let j = 0; j < count; j++) {
				s += alphabet[nextRand() % alphabet.length];
			}

			const cleanName = svexSanitizeFilename(s);
			expect(cleanName.length).toBeGreaterThan(0);
			expect(cleanName).not.toBe('.');
			expect(cleanName).not.toBe('..');
			expect(cleanName).not.toMatch(/[/\\"'<>:|?*\r\n]/);

			const cleanText = svexSanitizeText(s);
			expect(cleanText).not.toContain('\u0000');
			expect(cleanText).not.toContain('\u202E');

			const bytes = new TextEncoder().encode(s);
			expect(() => detectMimeFromBytes(bytes)).not.toThrow();

			const fuzzedHeaders = svexFileResponseHeaders(s, s, { inline: true, cacheControl: s });
			expect(() => new Headers(fuzzedHeaders)).not.toThrow();
		}

		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});
});

describe('Quinta ronda red-team (OWASP XSS, XXE, createSvex guard-merge, esquemas async y storageId hostiles)', () => {
	it('bloquea entidades HTML OWASP con ceros a la izquierda, XXE sin prólogo <?xml> y eventos sin espacio tras comillas', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. OWASP classic zero-padded decimal & hex entities without semicolons
		const zeroPaddedDecimal =
			'<a href="&#0000000106&#000000097&#0000000118&#000000097&#0000000115&#000000099&#0000000114&#0000000105&#0000000112&#0000000116&#000000058alert(1)">click</a>';
		expect(detectMimeFromBytes(enc(zeroPaddedDecimal))).toBe('text/html');

		const zeroPaddedHex = '<a href="&#x00000006a;avascript:alert(1)">click</a>';
		expect(detectMimeFromBytes(enc(zeroPaddedHex))).toBe('text/html');

		// 2. XXE payload sin `<?xml` y sin `doctype html/svg` -> clasificado como `text/xml` peligroso
		const xxePayload =
			'<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><foo>&xxe;</foo>';
		expect(detectMimeFromBytes(enc(xxePayload))).toBe('text/xml');
		expect(isDangerousWebMime('text/xml')).toBe(true);
		expect(resolveSniffedMime('text/plain', detectMimeFromBytes(enc(xxePayload)))).toBe('text/xml');

		// 3. Atributos pegados tras comillas y handlers HTML5 modernos
		expect(detectMimeFromBytes(enc('<img src="x"onerror=alert(1)>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<img alt=\'"\' title=">" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<marquee onstart=alert(1)>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<input onfocus=alert(1) autofocus>'))).toBe('text/html');
	});

	it('createSvex conserva defaults de seguridad (requireRegistered + purpose + deleteFile) al fusionar opciones locales', async () => {
		const externalDeleted: string[] = [];
		const svexStrict = createSvex({
			guard: { requireRegistered: true, purpose: 'kyc' },
			maxFiles: 2,
			deleteFile: (id) => {
				externalDeleted.push(id);
				return Promise.resolve();
			}
		});

		const schema = v.object({
			doc: v.pipe(v.file(), v.mimeType(['image/png']))
		});
		const { ctx } = createGuardedHarness({
			st_unreg: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_wrong: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_kyc: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, {
			storageId: asId('st_wrong'),
			ownerId: 'alice',
			purpose: 'avatar'
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_kyc'), ownerId: 'alice', purpose: 'kyc' });

		// Pasar { guard: { ownerId: 'alice' } } NO debe perder `requireRegistered: true` ni `purpose: 'kyc'`
		const rUnreg = await svexStrict.valid(
			ctx,
			schema,
			{ doc: asId('st_unreg') },
			{ guard: { ownerId: 'alice' } }
		);
		expect(rUnreg.ok).toBe(false);

		const rWrong = await svexStrict.valid(
			ctx,
			schema,
			{ doc: asId('st_wrong') },
			{ guard: { ownerId: 'alice' } }
		);
		expect(rWrong.ok).toBe(false);

		const rOk = await svexStrict.valid(
			ctx,
			schema,
			{ doc: asId('st_kyc') },
			{ guard: { ownerId: 'alice' } }
		);
		expect(rOk.ok).toBe(true);

		// svexStrict.deleteFiles respeta `defaults.deleteFile`
		await svexStrict.deleteFiles(ctx, asId('st_kyc'));
		expect(externalDeleted).toEqual(['st_kyc']);
	});

	it('esquemas asíncronos (v.objectAsync + v.checkAsync) limpian archivos subidos al fallar y resisten storageIds con nombres de prototipo', async () => {
		const asyncSchema = v.pipeAsync(
			v.objectAsync({
				slug: v.string(),
				portada: v.pipe(v.file(), v.mimeType(['image/png']))
			}),
			v.checkAsync(async (val) => {
				await Promise.resolve();
				return val.slug !== 'reservado';
			}, 'Slug reservado')
		);

		const { ctx, deletedStorage, storage } = createGuardedHarness({
			st_async: { size: 500, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_async') });

		const failAsync = await svexValid(ctx, asyncSchema, {
			slug: 'reservado',
			portada: asId('st_async')
		});
		expect(failAsync.ok).toBe(false);
		if (!failAsync.ok) {
			expect(failAsync.error.issues).toEqual([{ path: '$form', message: 'Slug reservado' }]);
		}
		expect(deletedStorage).toEqual(['st_async']);
		expect(storage.has('st_async')).toBe(false);

		// storageId con nombres de Object.prototype (`toString`, `constructor`, `__proto__`) no causan falsos hits en expectedSha256
		for (const evilId of ['toString', 'constructor', 'valueOf', '__proto__']) {
			const res = await svexValid(
				ctx,
				v.object({ portada: v.pipe(v.file(), v.mimeType(['image/png'])) }),
				{ portada: asId(evilId) },
				{ expectedSha256: {} }
			);
			expect(res.ok).toBe(false);
		}
	});
});

describe('Sexta ronda red-team (&sol; HTML5, polyglots ZIP/TIFF, colisión dotPath, variant/discriminatedUnion y extractStandardIssues)', () => {
	it('bloquea evasiones con &sol; / &colon sin punto y coma y polyglots cortos ZIP/TIFF', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. Entidad HTML5 &sol; y &colon sin punto y coma
		expect(
			detectMimeFromBytes(
				enc('<a href="data&colon;text&sol;html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>')
			)
		).toBe('text/html');
		expect(detectMimeFromBytes(enc('<a href="javascript&colonalert(1)">x</a>'))).toBe('text/html');

		// 2. Polyglots cortos ZIP (`PK\x03\x04<svg>`) y TIFF (`II*\x00<svg>`) -> capturados como SVG
		const fakeZipSvg = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc('<svg onload=alert(1)>')]);
		expect(detectMimeFromBytes(fakeZipSvg)).toBe('image/svg+xml');

		const fakeTiffSvg = new Uint8Array([
			0x49,
			0x49,
			0x2a,
			0x00,
			0,
			0,
			0,
			0,
			...enc('<svg onload=alert(1)>')
		]);
		expect(detectMimeFromBytes(fakeTiffSvg)).toBe('image/svg+xml');

		// 3. ZIP válido (>=30 B) y TIFF válido (>=8 B, IFD offset >=8) sí se reconocen
		const validZip = new Uint8Array(30);
		validZip.set([0x50, 0x4b, 0x03, 0x04], 0);
		expect(detectMimeFromBytes(validZip)).toBe('application/zip');

		const validTiff = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
		expect(detectMimeFromBytes(validTiff)).toBe('image/tiff');
	});

	it('evita colisión de claves dotPath en v.record (`a["b.c"]` vs `a.b.c`) y soporta uniones discriminadas con File', async () => {
		const svgBytes = new TextEncoder().encode('<svg onload=alert(1)></svg>');
		const recordSchema = v.object({
			a: v.record(
				v.string(),
				v.union([
					v.pipe(v.file(), v.mimeType(['image/png'], 'Solo PNG')),
					v.record(v.string(), v.pipe(v.file(), v.mimeType(['image/png'], 'Solo PNG')))
				])
			)
		});

		const { ctx, deletedStorage } = createGuardedHarness({
			st_ok: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
			st_evil: { size: svgBytes.byteLength, contentType: 'image/png', bytes: svgBytes }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_ok') });
		await svexRegisterUpload(ctx, { storageId: asId('st_evil') });

		// Antes, ['a', 'b.c'] y ['a', 'b', 'c'] colisionaban en 'a.b.c' y st_evil escapaba a validación/limpieza
		const collisionRes = await svexValid(ctx, recordSchema, {
			a: {
				'b.c': asId('st_ok'),
				b: { c: asId('st_evil') }
			}
		});
		expect(collisionRes.ok).toBe(false);
		expect(deletedStorage.sort()).toEqual(['st_evil', 'st_ok']);

		// Uniones discriminadas (Valibot v.variant y Zod z.discriminatedUnion) con File
		const zodDisc = z.discriminatedUnion('tipo', [
			z.object({ tipo: z.literal('foto'), archivo: z.file().mime(['image/png']) }),
			z.object({ tipo: z.literal('texto'), cuerpo: z.string().min(2) })
		]);
		const { ctx: ctxD } = createGuardedHarness({
			st_d: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctxD, { storageId: asId('st_d') });
		const discOk = await svexValid(ctxD, zodDisc, { tipo: 'foto', archivo: asId('st_d') });
		expect(discOk.ok).toBe(true);
		if (discOk.ok && discOk.data.tipo === 'foto') {
			expect(discOk.data.archivo).toBe('st_d');
		}
	});

	it('extractStandardIssues([]) no lanza TypeError y maxIssues/maxUnregisteredAgeMs NaN caen a límites seguros', async () => {
		expect(extractStandardIssues([])).toEqual([]);
		expect(extractStandardIssues([{ path: ['a'], message: 'malo' }], Number.NaN)).toEqual([
			{ path: 'a', message: 'malo' }
		]);
		expect(extractStandardIssues([{ path: ['a'], message: 'malo' }], -5)).toEqual([
			{ path: 'a', message: 'malo' }
		]);

		// maxUnregisteredAgeMs: NaN no debe anular el límite de antigüedad de archivos no registrados
		const oldTime = Date.now() - 2 * 60 * 60 * 1000;
		const { ctx } = createGuardedHarness({
			st_old: { size: 300, contentType: 'image/png', creationTime: oldTime, bytes: PNG_MAGIC }
		});
		const guard = svexCreateUploadGuard(ctx, { maxUnregisteredAgeMs: Number.NaN });
		expect(
			await guard.verifyFileOwnership('st_old', {
				size: 300,
				contentType: 'image/png',
				creationTime: oldTime
			})
		).toBe(false);
	});
});

describe('Séptima ronda red-team (polyglots ASCII AVIF/MP4/WebP/OGG/GIF/PDF y Zod v4 z.union con clave repetida)', () => {
	it('bloquea polyglots ASCII en AVIF, MP4, WebP, OGG, GIF y PDF mientras acepta cabeceras binarias válidas', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// Polyglots puros ASCII que antes engañaban al sniffer como binarios seguros
		expect(detectMimeFromBytes(enc('AAAAftypavif<svg onload=alert(1)>'))).toBe('image/svg+xml');
		expect(detectMimeFromBytes(enc('AAAAftypisom<script>alert(1)</script>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('RIFFAAAAWEBP<svg onload=alert(1)>'))).toBe('image/svg+xml');
		expect(detectMimeFromBytes(enc('RIFFAAAAWEBPVP8<svg onload=alert(1)>'))).toBe('image/svg+xml');
		expect(detectMimeFromBytes(enc('OggS<script>alert(1)</script>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('GIF89a<svg onload=alert(1)>'))).toBe('image/svg+xml');
		expect(detectMimeFromBytes(enc('GIF89a<script>alert(1)</script>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('%PDF-1.<script>alert(1)</script>'))).toBe('text/html');

		// Cabeceras binarias reales siguen pasando limpiamente
		const validAvif = new Uint8Array([
			0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00,
			0x00, 0x6d, 0x69, 0x66, 0x31
		]);
		expect(detectMimeFromBytes(validAvif)).toBe('image/avif');

		// WebP VP8 keyframe válido (26 B con sync code 9D 01 2A en offset 23..25)
		const validWebp = new Uint8Array([
			0x52, 0x49, 0x46, 0x46, 0x1e, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
			0x20, 0x12, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00
		]);
		expect(detectMimeFromBytes(validWebp)).toBe('image/webp');

		// GIF89a 1x1 mínimo sin Global Color Table (13 B header + 0x3b trailer)
		const validGif = new Uint8Array([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x3b
		]);
		expect(detectMimeFromBytes(validGif)).toBe('image/gif');
	});

	it('Valibot v.union y Zod v4 z.union con nombre de clave repetido (`item.item`) validan archivos reales y eliminan SVG falsificado', async () => {
		const zodSameKeySchema = z.object({
			item: z.union([
				z.object({ item: z.file().mime(['image/png']) }),
				z.object({ texto: z.string().min(2) })
			])
		});
		const valibotSameKeySchema = v.object({
			item: v.union([
				v.object({ item: v.pipe(v.file(), v.mimeType(['image/png'], 'Solo PNG')) }),
				v.object({ texto: v.pipe(v.string(), v.minLength(2)) })
			])
		});

		const svgBytes = new TextEncoder().encode('<svg onload=alert(1)></svg>');
		for (const schema of [zodSameKeySchema, valibotSameKeySchema]) {
			const { ctx, deletedStorage } = createGuardedHarness({
				st_ok: { size: 400, contentType: 'image/png', bytes: PNG_MAGIC },
				st_evil: { size: svgBytes.byteLength, contentType: 'image/png', bytes: svgBytes }
			});
			await svexRegisterUpload(ctx, { storageId: asId('st_ok') });
			await svexRegisterUpload(ctx, { storageId: asId('st_evil') });

			// Caso válido: el storageId anidado en `item.item` debe detectarse, validarse y restaurarse
			const okRes = await svexValid(ctx, schema, {
				item: { item: asId('st_ok') }
			});
			expect(okRes.ok).toBe(true);
			if (okRes.ok && 'item' in okRes.data.item) {
				expect(okRes.data.item.item).toBe('st_ok');
			}

			// Caso ofensivo: SVG disfrazado de PNG en `item.item` debe ser rechazado y borrado de `_storage`
			const evilRes = await svexValid(ctx, schema, {
				item: { item: asId('st_evil') }
			});
			expect(evilRes.ok).toBe(false);
			expect(deletedStorage).toContain('st_evil');
		}
	});
});

describe('Octava ronda red-team (auditoría exhaustiva: HTML5 --!>, polyglots GIF/VP8/VP8L/PDF, z.union .max(N), IDOR svexDeleteFiles y purpose)', () => {
	it('bloquea bypasses HTML5 (--!>, <!-->, <? >), data:text/javascript y TODOS los polyglots ASCII en imágenes inline', () => {
		const enc = (s: string) => new TextEncoder().encode(s);

		// 1. Diferenciales WHATWG HTML5 en comentarios, bogus comments y desincronización de comillas en atributos sin comillas
		expect(detectMimeFromBytes(enc('<!-- foo --!><img src=x onerror=alert(1)> -->'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<!--><img src=x onerror=alert(1)> -->'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<!---><img src=x onerror=alert(1)> -->'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<? bogus ><img src=x onerror=alert(1)> ?>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc(`${'<!-->'.repeat(700)}<script>alert(1)</script>`))).toBe(
			'text/html'
		);

		// 1b. Desincronización de comillas en atributos sin comillas o nombres de atributo (WHATWG §13.2.5)
		expect(detectMimeFromBytes(enc('<div class=a"b><img alt="c>d" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc("<div class=a'b><img alt='c>d' onerror=alert(1)>"))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<x y=1"2><img title=">" onerror=alert(1)>'))).toBe('text/html');
		expect(detectMimeFromBytes(enc('<x "a><img src=x title="a>b" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<a a=="x>y"><img title=">" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<div a/="b>c"><img alt=">" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<div a="x"=">"><img alt="a>b" onerror=alert(1)>'))).toBe(
			'text/html'
		);
		expect(
			detectMimeFromBytes(enc('<div oncontentvisibilityautostatechange=alert(1)>x</div>'))
		).toBe('text/html');

		// 2. data:text/javascript en atributos HTML
		expect(detectMimeFromBytes(enc('<a href="data:text/javascript,alert(1)">x</a>'))).toBe(
			'text/html'
		);
		expect(detectMimeFromBytes(enc('<a href="data:application/ecmascript,alert(1)">x</a>'))).toBe(
			'text/html'
		);

		// 3. Polyglots ASCII avanzados WebP VP8/VP8L, GIF89a (!, ;, ,) y PDF sin EOL
		const asciiPolyglots = [
			'RIFFAAAAWEBPVP8 <svg onload=alert(1)>',
			'RIFFzzzzWEBPVP8 \x01\x00\x00\x00<svg>',
			'RIFFzzzzWEBPVP8LAAAA/<svg onload=alert(1)>',
			'GIF89aAAAA   !<svg onload=alert(1)>',
			'GIF89aAAAA   ;<svg onload=alert(1)>',
			'GIF89aAAAA   ,AAAAAAAAA<svg onload=alert(1)>',
			'%PDF-1.7<script>alert(1)</script>'
		];
		for (const payload of asciiPolyglots) {
			const mime = detectMimeFromBytes(enc(payload));
			expect(mime).not.toBeNull();
			expect(isSafeInlineImageMime(mime ?? '')).toBe(false);
			expect(isDangerousWebMime(mime ?? '')).toBe(true);
		}

		// 4. Cabeceras binarias RFC válidas para VP8L, VP8X y GIF89a con GCE / Image Descriptor siguen pasando
		const validVp8l = new Uint8Array([
			0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
			0x4c, 0x10, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x00
		]);
		expect(detectMimeFromBytes(validVp8l)).toBe('image/webp');

		const validVp8x = new Uint8Array([
			0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
			0x58, 0x0a, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
		]);
		expect(detectMimeFromBytes(validVp8x)).toBe('image/webp');

		const validGifGce = new Uint8Array([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x21, 0xf9,
			0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x3b
		]);
		expect(detectMimeFromBytes(validGifGce)).toBe('image/gif');

		const validGifImg = new Uint8Array([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00,
			0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x00, 0x3b
		]);
		expect(detectMimeFromBytes(validGifImg)).toBe('image/gif');
	});

	it('svexSanitizeFilename protege CON con espacios, COM0, longitud <= 180 y fallback hostil; parseDotPath resiste enteros gigantes', () => {
		expect(svexSanitizeFilename('CON .txt')).toBe('_CON .txt');
		expect(svexSanitizeFilename('COM0.pdf')).toBe('_COM0.pdf');
		expect(svexSanitizeFilename(`CON.${'a'.repeat(178)}`).length).toBeLessThanOrEqual(180);
		expect(svexSanitizeFilename('   ', '../evil\r\n.exe')).toBe('evil.exe');
		expect(svexSanitizeFilename('   ', '...')).toBe('archivo');

		// Números gigantes no deben convertirse en 1e+23 ni Infinity en parseDotPath
		const parsedHuge = parseDotPath('items.99999999999999999999999.nombre');
		expect(parsedHuge).toEqual(['items', '99999999999999999999999', 'nombre']);
		expect(typeof parsedHuge[1]).toBe('string');
	});

	it('Zod v4 z.union con z.array(z.file()).max(2) y z.record con clave punteada limpian TODOS los archivos excedentes', async () => {
		const unionArraySchema = z.object({
			media: z.union([
				z.object({ fotos: z.array(z.file().mime(['image/png'])).max(2) }),
				z.object({ enlace: z.url() })
			])
		});

		const { ctx, deletedStorage } = createGuardedHarness({
			st_1: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
			st_2: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
			st_3: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_1') });
		await svexRegisterUpload(ctx, { storageId: asId('st_2') });
		await svexRegisterUpload(ctx, { storageId: asId('st_3') });

		const res = await svexValid(ctx, unionArraySchema, {
			media: { fotos: [asId('st_1'), asId('st_2'), asId('st_3')] }
		});
		expect(res.ok).toBe(false);
		expect(deletedStorage.sort()).toEqual(['st_1', 'st_2', 'st_3']);
	});

	it('svexDeleteFiles bloquea IDOR entre usuarios, protege externos no registrados y commit/deleteFiles no borran tracking si falla storage.delete', async () => {
		const {
			ctx: ctxAlice,
			storage,
			rows
		} = createGuardedHarness(
			{
				st_alice: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_ext: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice'
		);
		await svexRegisterUpload(ctxAlice, { storageId: asId('st_alice'), purpose: 'avatar' });

		// 1. Bob intenta borrar el archivo de Alice vía svexDeleteFiles -> BLOQUEADO
		const ctxBob: SvexUploadGuardMutationCtx = {
			...ctxAlice,
			auth: { getUserIdentity: () => Promise.resolve({ subject: 'bob' }) }
		};
		await svexDeleteFiles(ctxBob, asId('st_alice'));
		expect(storage.has('st_alice')).toBe(true);
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_alice')).toBe(true);

		// 2. Bajo requireRegistered: true, svexDeleteFiles jamás borra archivos externos no registrados
		await svexDeleteFiles(ctxAlice, asId('st_ext'), { guard: { requireRegistered: true } });
		expect(storage.has('st_ext')).toBe(true);

		// 3. Si deleteFile falla/rechaza, la fila de svex_upload_guard NO se borra (evita desincronización)
		await svexDeleteFiles(ctxAlice, asId('st_alice'), {
			deleteFile: () => Promise.reject(new Error('Fallo temporal de storage'))
		});
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_alice')).toBe(true);

		// 4. Igual en commit(): si falla el borrado del archivo reemplazado, su fila de tracking permanece
		const schema = v.object({ avatar: v.optional(v.pipe(v.file(), v.mimeType(['image/png']))) });
		const editRes = await svexValid(
			ctxAlice,
			schema,
			{ avatar: undefined },
			{
				keepExisting: asId('st_alice'),
				guard: { ownerId: 'alice', purpose: 'avatar' },
				deleteFile: () => Promise.reject(new Error('storage offline'))
			}
		);
		expect(editRes.ok).toBe(true);
		if (editRes.ok) {
			await editRes.commit();
		}
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_alice')).toBe(true);
	});

	it('keepExisting valida purpose en verifyFileOwnership y markClaimed persiste purpose para que ediciones futuras limpien el archivo previo', async () => {
		const { ctx, storage, deletedStorage } = createGuardedHarness(
			{
				st_legacy: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_wrong_purpose: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_new: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice'
		);
		await svexRegisterUpload(ctx, { storageId: asId('st_wrong_purpose'), purpose: 'factura' });
		await svexRegisterUpload(ctx, { storageId: asId('st_new'), purpose: 'avatar' });

		const schema = v.object({ avatar: v.pipe(v.file(), v.mimeType(['image/png'])) });

		// 1. keepExisting con un archivo registrado bajo otro purpose ('factura' != 'avatar') -> RECHAZADO
		const wrongPurposeRes = await svexValid(
			ctx,
			schema,
			{ avatar: asId('st_wrong_purpose') },
			{
				keepExisting: asId('st_wrong_purpose'),
				guard: { ownerId: 'alice', purpose: 'avatar' }
			}
		);
		expect(wrongPurposeRes.ok).toBe(false);

		// 2. Edición #1 sobre documento legacy (st_legacy aún no tenía fila en guard): commit() debe registrar purpose: 'avatar'
		const edit1 = await svexValid(
			ctx,
			schema,
			{ avatar: asId('st_legacy') },
			{
				keepExisting: asId('st_legacy'),
				guard: { ownerId: 'alice', purpose: 'avatar' }
			}
		);
		expect(edit1.ok).toBe(true);
		if (edit1.ok) {
			await edit1.commit();
		}

		// 3. Edición #2: reemplazar st_legacy por st_new debe autorizar y borrar st_legacy (antes fallaba por purpose undefined)
		const edit2 = await svexValid(
			ctx,
			schema,
			{ avatar: asId('st_new') },
			{
				keepExisting: asId('st_legacy'),
				guard: { ownerId: 'alice', purpose: 'avatar' }
			}
		);
		expect(edit2.ok).toBe(true);
		if (edit2.ok) {
			await edit2.commit();
		}
		expect(deletedStorage).toContain('st_legacy');
		expect(storage.has('st_legacy')).toBe(false);
	});

	it('storageId malformado que provoca excepción en db.system.get devuelve error limpio, limpia archivos hermanos y data:*/*+xml queda bloqueado', async () => {
		const enc = (s: string) => new TextEncoder().encode(s);
		expect(detectMimeFromBytes(enc('<a href="data:application/rss+xml,<rss/>">x</a>'))).toBe(
			'text/html'
		);

		const { ctx, deletedStorage } = createGuardedHarness({
			st_sibling: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_sibling') });

		const throwingCtx: SvexUploadGuardMutationCtx = {
			...ctx,
			db: {
				...ctx.db,
				system: {
					get: (table, id) => {
						if (!String(id).startsWith('st_')) {
							return Promise.reject(new Error(`Invalid ID: ${String(id)}`));
						}
						return ctx.db.system.get(table, id);
					}
				}
			}
		};

		const multiSchema = v.object({
			fotos: v.array(v.pipe(v.file(), v.mimeType(['image/png'])))
		});
		const res = await svexValid(throwingCtx, multiSchema, {
			fotos: [asId('st_sibling'), asId('malformed-not-an-id')]
		});
		expect(res.ok).toBe(false);
		expect(deletedStorage).toContain('st_sibling');

		// svexRegisterUpload con ID malformado tampoco lanza error interno crudo, sino ConvexError controlado
		await expect(
			svexRegisterUpload(throwingCtx, { storageId: asId('malformed-not-an-id') })
		).rejects.toThrow(ConvexError);
	});
});

describe('API ergonómica unificada (svexFail polimórfico y callback automático en svexValid)', () => {
	it('svexFail acepta 1 mensaje general, (campo, msg), objeto { campo: msg } y array, bloqueando __proto__', () => {
		const catchData = (fn: () => never) => {
			try {
				fn();
			} catch (err) {
				expect(err).toBeInstanceOf(ConvexError);
				return (err as ConvexError<Value>).data;
			}
			throw new Error('Debió lanzar');
		};

		// 1. Error general del formulario ($form)
		expect(catchData(() => svexFail('No tienes permisos'))).toEqual({
			__svex: 'validation',
			issues: [{ path: '$form', message: 'No tienes permisos' }]
		});

		// 2. Error en 1 campo específico
		expect(catchData(() => svexFail('titulo', 'Ya existe'))).toEqual({
			__svex: 'validation',
			issues: [{ path: 'titulo', message: 'Ya existe' }]
		});

		// 3. Errores en varios campos con objeto + bloqueo total de claves prohibidas (__proto__, a.constructor)
		const hostileObj = JSON.parse(
			'{"__proto__":"evil","a.constructor":"evil2","email":"Correo ocupado","slug":"Slug ocupado","$form":"Revisa los datos"}'
		) as Record<string, string>;
		expect(catchData(() => svexFail(hostileObj))).toEqual({
			__svex: 'validation',
			issues: [
				{ path: 'email', message: 'Correo ocupado' },
				{ path: 'slug', message: 'Slug ocupado' },
				{ path: '$form', message: 'Revisa los datos' }
			]
		});

		// 4. Entradas maliciosas / basura en runtime jamás producen payload inválido ni exceden 200 issues
		expect(catchData(() => svexFail(null as unknown as string))).toEqual({
			__svex: 'validation',
			issues: [{ path: '$form', message: 'Error de validación' }]
		});
		expect(catchData(() => svexFail('campo', 123 as unknown as string))).toEqual({
			__svex: 'validation',
			issues: [{ path: 'campo', message: 'Error de validación' }]
		});
		expect(catchData(() => svexFail({}))).toEqual({
			__svex: 'validation',
			issues: [{ path: '$form', message: 'Error de validación' }]
		});
		const bigObj: Record<string, string> = {};
		for (let i = 0; i < 350; i++) bigObj[`campo_${i}`] = `Err ${i}`;
		const bigPayload = catchData(() => svexFail(bigObj)) as { issues: unknown[] };
		expect(bigPayload.issues).toHaveLength(200);
	});

	it('svexValid(ctx, schema, args, callback) automatiza commit, intercepta svexFail limpiando archivos nuevos y borra 1 de 3 al editar', async () => {
		const galeriaSchema = v.object({
			nombre: v.pipe(v.string(), v.minLength(2)),
			imagenesIds: v.optional(
				v.pipe(v.array(v.pipe(v.file(), v.mimeType(['image/png']))), v.maxLength(5))
			)
		});

		const { ctx, storage, rows, deletedStorage } = createGuardedHarness(
			{
				st_1: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_2: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_3: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_fail: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC },
				st_crash: { size: 300, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice'
		);
		for (const id of ['st_1', 'st_2', 'st_3', 'st_fail', 'st_crash']) {
			await svexRegisterUpload(ctx, { storageId: asId(id) });
		}

		// 1. Creación con 3 archivos: callback retorna svexMsg y commit() se ejecuta automáticamente
		const created = await svexValid(
			ctx,
			galeriaSchema,
			{ nombre: 'Camisa', imagenesIds: [asId('st_1'), asId('st_2'), asId('st_3')] },
			(data) => {
				expect(data.imagenesIds).toEqual(['st_1', 'st_2', 'st_3']);
				return svexMsg('success', 'Creado', { count: data.imagenesIds?.length ?? 0 });
			}
		);
		expect(isSvexMessage(created)).toBe(true);
		expect(
			Array.from(rows.values())
				.filter((r) => ['st_1', 'st_2', 'st_3'].includes(r.storageId))
				.every((r) => r.status === 'claimed')
		).toBe(true);

		// 2. svexFail({ nombre, ... }) dentro del callback: borra el archivo nuevo st_fail sin throw y devuelve validation payload
		const dup = await svexValid(
			ctx,
			galeriaSchema,
			{ nombre: 'Camisa', imagenesIds: [asId('st_fail')] },
			() => {
				svexFail({ nombre: 'Nombre duplicado', $form: 'No se pudo guardar' });
			}
		);
		expect(isSvexValidationError(dup)).toBe(true);
		if (isSvexValidationError(dup)) {
			expect(dup.issues).toEqual([
				{ path: 'nombre', message: 'Nombre duplicado' },
				{ path: '$form', message: 'No se pudo guardar' }
			]);
		}
		expect(storage.has('st_fail')).toBe(false);
		expect(deletedStorage).toContain('st_fail');

		// 3. Error inesperado NO-svex dentro del callback se relanza (para rollback en Convex) y NO marca claimed
		await expect(
			svexValid(ctx, galeriaSchema, { nombre: 'Crash', imagenesIds: [asId('st_crash')] }, () => {
				throw new Error('DB caída');
			})
		).rejects.toThrow('DB caída');
		const crashRow = Array.from(rows.values()).find((r) => r.storageId === 'st_crash');
		expect(crashRow?.status).toBe('pending');

		// 4. Edición: tenía 3 archivos [st_1, st_2, st_3] y el usuario quita st_2 (quedan [st_1, st_3])
		const edited = await svexValid(
			ctx,
			galeriaSchema,
			{ nombre: 'Camisa Pro', imagenesIds: [asId('st_1'), asId('st_3')] },
			{ keepExisting: [asId('st_1'), asId('st_2'), asId('st_3')] },
			(data) => {
				expect(data.imagenesIds).toEqual(['st_1', 'st_3']);
				return svexMsg('success', 'Actualizado');
			}
		);
		expect(isSvexMessage(edited)).toBe(true);
		expect(storage.has('st_1')).toBe(true);
		expect(storage.has('st_2')).toBe(false); // Solo st_2 fue borrado automáticamente
		expect(storage.has('st_3')).toBe(true);

		// 5. Edición quitando TODOS los archivos restantes ([st_1, st_3] -> []) vía createSvex
		const svex = createSvex({ guard: true });
		const cleared = await svex.valid(
			ctx,
			galeriaSchema,
			{ nombre: 'Sin fotos', imagenesIds: [] },
			{ keepExisting: [asId('st_1'), asId('st_3')] },
			() => svexMsg('info', 'Fotos quitadas')
		);
		expect(isSvexMessage(cleared)).toBe(true);
		expect(storage.has('st_1')).toBe(false);
		expect(storage.has('st_3')).toBe(false);
	});

	it('pruebas ofensivas del callback svexValid: callback omitido si falla schema, retorno validation sin commit, ConvexError ajeno relanzado, cleanupOnFail:false, maxIssues y protección keepExisting con Zod v4', async () => {
		const zodSchema = z.object({
			nombre: z.string().trim().min(3, 'Mínimo 3'),
			imagenesIds: z
				.array(z.file().mime(['image/png'], 'Solo PNG'))
				.max(5)
				.optional()
		});

		const { ctx, storage, rows, deletedStorage } = createGuardedHarness(
			{
				st_keep_1: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC },
				st_keep_2: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC },
				st_spoof: {
					size: 120,
					contentType: 'image/png',
					bytes: new TextEncoder().encode('<svg onload="alert(1)"></svg>')
				},
				st_new_fail: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC },
				st_manual_val: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC },
				st_no_clean: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC },
				st_biz_err: { size: 200, contentType: 'image/png', bytes: PNG_MAGIC }
			},
			'alice'
		);
		for (const id of [
			'st_keep_1',
			'st_keep_2',
			'st_spoof',
			'st_new_fail',
			'st_manual_val',
			'st_no_clean',
			'st_biz_err'
		]) {
			await svexRegisterUpload(ctx, { storageId: asId(id) });
		}
		// Consolidar keep_1 y keep_2
		await svexValid(
			ctx,
			zodSchema,
			{ nombre: 'Base', imagenesIds: [asId('st_keep_1'), asId('st_keep_2')] },
			undefined,
			() => svexMsg('success', 'Base')
		);

		// 1. Archivo spoofeado SVG->PNG: el callback NUNCA se ejecuta y st_spoof se borra
		const neverCalled = vi.fn(() => svexMsg('success', 'No debería ejecutarse'));
		const spoofRes = await svexValid(
			ctx,
			zodSchema,
			{ nombre: 'Ataque', imagenesIds: [asId('st_spoof')] },
			neverCalled
		);
		expect(neverCalled).not.toHaveBeenCalled();
		expect(isSvexValidationError(spoofRes)).toBe(true);
		expect(storage.has('st_spoof')).toBe(false);

		// 2. Edición: svexFail con archivo nuevo + keepExisting borra SOLO el nuevo y JAMÁS los keepExisting, respetando maxIssues
		const editFail = await svexValid(
			ctx,
			zodSchema,
			{ nombre: 'Editado', imagenesIds: [asId('st_keep_1'), asId('st_new_fail')] },
			{ keepExisting: [asId('st_keep_1'), asId('st_keep_2')], maxIssues: 2 },
			() => {
				svexFail({ a: 'Err A', b: 'Err B', c: 'Err C' });
			}
		);
		expect(isSvexValidationError(editFail)).toBe(true);
		if (isSvexValidationError(editFail)) {
			expect(editFail.issues).toHaveLength(2);
		}
		expect(storage.has('st_new_fail')).toBe(false);
		expect(storage.has('st_keep_1')).toBe(true);
		expect(storage.has('st_keep_2')).toBe(true);

		// 3. Si el callback retorna manualmente un SvexValidationPayload, NO ejecuta commit() y limpia el archivo nuevo
		const manualVal = await svexValid(
			ctx,
			zodSchema,
			{ nombre: 'Manual', imagenesIds: [asId('st_keep_1'), asId('st_manual_val')] },
			{ keepExisting: [asId('st_keep_1'), asId('st_keep_2')] },
			() => ({
				__svex: 'validation' as const,
				issues: [{ path: 'nombre', message: 'Rechazo manual' }]
			})
		);
		expect(isSvexValidationError(manualVal)).toBe(true);
		expect(storage.has('st_manual_val')).toBe(false);
		expect(storage.has('st_keep_1')).toBe(true);
		expect(storage.has('st_keep_2')).toBe(true);

		// 4. cleanupOnFail: false se respeta también cuando el callback llama a svexFail(...)
		const noCleanRes = await svexValid(
			ctx,
			zodSchema,
			{ nombre: 'NoClean', imagenesIds: [asId('st_no_clean')] },
			{ cleanupOnFail: false },
			() => {
				svexFail('nombre', 'Sin borrar');
			}
		);
		expect(isSvexValidationError(noCleanRes)).toBe(true);
		expect(storage.has('st_no_clean')).toBe(true);
		expect(deletedStorage).not.toContain('st_no_clean');

		// 5. ConvexError de negocio (NO svexFail) dentro del callback se relanza intacto y NO marca claimed
		await expect(
			svexValid(ctx, zodSchema, { nombre: 'Pago', imagenesIds: [asId('st_biz_err')] }, () => {
				throw new ConvexError('Saldo insuficiente');
			})
		).rejects.toThrow(ConvexError);
		const bizRow = Array.from(rows.values()).find((r) => r.storageId === 'st_biz_err');
		expect(bizRow?.status).toBe('pending');
	});
});
