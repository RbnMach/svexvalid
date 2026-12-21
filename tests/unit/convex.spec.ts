import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ConvexError, type GenericId, type Value } from 'convex/values';
import * as v from 'valibot';
import { z } from 'zod';
import {
	createSvex,
	isSvexMessage,
	isSvexValidationError,
	svexValid,
	svexCleanupFiles,
	svexCreateUploadGuard,
	svexDeleteFiles,
	svexFail,
	svexFailForm,
	svexFailIssues,
	svexFileResponseHeaders,
	svexMsg,
	svexPurgeOrphanUploads,
	svexPurgeOrphansReturn,
	svexRegisterUpload,
	svexReturn,
	svexSafeValid,
	svexTables,
	type SvexMutationCtx,
	type SvexStorageSystemDoc,
	type SvexUploadRecord,
	type SvexUploadGuardMutationCtx
} from '../../src/lib/convex/index.js';

const DEFAULT_PNG_MAGIC = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00
]);
const DEFAULT_JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const DEFAULT_WEBP_MAGIC = new Uint8Array([
	0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
]);

function defaultMagicBytesFor(contentType?: string): Uint8Array {
	const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase();
	if (mime === 'image/png') return DEFAULT_PNG_MAGIC;
	if (mime === 'image/jpeg') return DEFAULT_JPEG_MAGIC;
	if (mime === 'image/webp') return DEFAULT_WEBP_MAGIC;
	return new Uint8Array([]);
}

type MockFileEntry = {
	size: number;
	contentType?: string;
	creationTime?: number;
	sha256?: string;
	bytes?: Uint8Array;
};

function createMockCtx(initialFiles: Record<string, MockFileEntry> = {}) {
	const store = new Map<string, MockFileEntry>(Object.entries(initialFiles));
	const deleted: string[] = [];

	const ctx: SvexMutationCtx = {
		db: {
			system: {
				get: vi.fn((_table: '_storage', id: GenericId<'_storage'>) => {
					const entry = store.get(id);
					if (!entry) return Promise.resolve(null);
					const doc: SvexStorageSystemDoc = {
						_id: id,
						size: entry.size,
						contentType: entry.contentType,
						sha256: entry.sha256,
						_creationTime: entry.creationTime ?? Date.now()
					};
					return Promise.resolve(doc);
				})
			}
		},
		storage: {
			delete: vi.fn((id: GenericId<'_storage'>) => {
				deleted.push(id);
				store.delete(id);
				return Promise.resolve();
			}),
			get: vi.fn((id: GenericId<'_storage'>) => {
				const entry = store.get(id);
				if (!entry) return Promise.resolve(null);
				const bytes = entry.bytes ?? defaultMagicBytesFor(entry.contentType);
				const copy = new Uint8Array(bytes.byteLength);
				copy.set(bytes);
				return Promise.resolve(new Blob([copy], { type: entry.contentType ?? '' }));
			})
		}
	};

	return { ctx, deleted, store };
}

const asId = (id: string) => id as GenericId<'_storage'>;

describe('svexvalid/convex aislamiento (0 Svelte / 0 DOM)', () => {
	it('no importa svelte, convex-svelte ni APIs del DOM en src/lib/convex ni src/lib/shared', () => {
		const dirs = [join(process.cwd(), 'src/lib/convex'), join(process.cwd(), 'src/lib/shared')];

		for (const dir of dirs) {
			for (const file of readdirSync(dir)) {
				if (!file.endsWith('.ts')) continue;
				const content = readFileSync(join(dir, file), 'utf8');
				expect(content).not.toMatch(/from\s+['"]svelte(\/|['"])/);
				expect(content).not.toMatch(/from\s+['"]convex-svelte['"]/);
				expect(content).not.toMatch(/\$app\//);
				expect(content).not.toMatch(/\b(window|document|XMLHttpRequest|HTMLElement)\b/);
			}
		}
	});
});

describe('svexValid (sin archivos), svexSafeValid, svexFail* y svexMsg', () => {
	const valibotSchema = v.object({
		nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
		precio: v.pipe(v.number(), v.minValue(0.01, 'Debe ser mayor a 0'))
	});

	const zodSchema = z.object({
		nombre: z.string().trim().min(3, 'Mínimo 3 caracteres'),
		precio: z.number().min(0.01, 'Debe ser mayor a 0')
	});

	it('valida y transforma con Valibot y Zod sin archivos', async () => {
		const vOut = await svexValid(valibotSchema, { nombre: '  Café  ', precio: 12.5 });
		expect(vOut).toEqual({ nombre: 'Café', precio: 12.5 });

		const zOut = await svexValid(zodSchema, { nombre: '  Té verde  ', precio: 8 });
		expect(zOut).toEqual({ nombre: 'Té verde', precio: 8 });
	});

	it('lanza ConvexError con contrato __svex cuando falla svexValid sin archivos', async () => {
		let caught: unknown;
		try {
			await svexValid(valibotSchema, { nombre: 'ab', precio: 0 });
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(ConvexError);
		const data = (caught as ConvexError<Value>).data;
		expect(isSvexValidationError(data)).toBe(true);
		if (isSvexValidationError(data)) {
			expect(data.issues).toEqual([
				{ path: 'nombre', message: 'Mínimo 3 caracteres' },
				{ path: 'precio', message: 'Debe ser mayor a 0' }
			]);
		}
	});

	it('svexSafeValid retorna { ok } sin lanzar excepciones', async () => {
		const okRes = await svexSafeValid(zodSchema, { nombre: 'Mesa', precio: 100 });
		expect(okRes).toEqual({ ok: true, data: { nombre: 'Mesa', precio: 100 } });

		const errRes = await svexSafeValid(zodSchema, { nombre: 'a', precio: -5 });
		expect(errRes.ok).toBe(false);
		if (!errRes.ok) {
			expect(errRes.issues).toHaveLength(2);
		}
	});

	it('svexFail, svexFailForm y svexFailIssues lanzan ConvexError estructurado', () => {
		expect(() => svexFail('email', 'Ya registrado')).toThrow(ConvexError);
		try {
			svexFail('email', 'Ya registrado');
		} catch (err) {
			expect((err as ConvexError<Value>).data).toEqual({
				__svex: 'validation',
				issues: [{ path: 'email', message: 'Ya registrado' }]
			});
		}

		try {
			svexFailForm('No autorizado');
		} catch (err) {
			expect((err as ConvexError<Value>).data).toEqual({
				__svex: 'validation',
				issues: [{ path: '$form', message: 'No autorizado' }]
			});
		}

		try {
			svexFailIssues([
				{ path: 'a', message: 'err a' },
				{ path: 'b', message: 'err b' }
			]);
		} catch (err) {
			expect((err as ConvexError<Value>).data).toEqual({
				__svex: 'validation',
				issues: [
					{ path: 'a', message: 'err a' },
					{ path: 'b', message: 'err b' }
				]
			});
		}
	});

	it('svexMsg soporta las 3 sobrecargas correctamente', () => {
		const m1 = svexMsg('Guardado');
		expect(m1).toEqual({ __svex: 'message', type: 'success', text: 'Guardado' });
		expect(isSvexMessage(m1)).toBe(true);

		const m2 = svexMsg('info', 'Producto creado', { id: 'p_1' });
		expect(m2).toEqual({
			__svex: 'message',
			type: 'info',
			text: 'Producto creado',
			data: { id: 'p_1' }
		});

		const m3 = svexMsg({
			type: 'warning',
			text: 'Stock bajo',
			data: { stock: 2 },
			meta: { duration: 6000, description: 'Reponer pronto' }
		});
		expect(m3).toEqual({
			__svex: 'message',
			type: 'warning',
			text: 'Stock bajo',
			data: { stock: 2 },
			meta: { duration: 6000, description: 'Reponer pronto' }
		});
	});
});

describe('svexValid con archivos en Convex (Valibot v1 y Zod v4)', () => {
	const productoValibot = v.pipe(
		v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
			precio: v.pipe(v.number(), v.minValue(1, 'Mínimo 1')),
			portada: v.optional(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo imágenes'),
					v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
				)
			),
			imagenesIds: v.optional(
				v.pipe(
					v.array(
						v.pipe(
							v.file('Archivo inválido'),
							v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo imágenes'),
							v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
						)
					),
					v.maxLength(2, 'Máximo 2 imágenes')
				)
			)
		}),
		v.check((val) => val.nombre !== 'PROHIBIDO', 'Nombre reservado')
	);

	const productoZod = z
		.object({
			nombre: z.string().trim().min(3, 'Mínimo 3 caracteres'),
			precio: z.number().min(1, 'Mínimo 1'),
			portada: z
				.file('Archivo inválido')
				.mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo imágenes')
				.max(2 * 1024 * 1024, 'Máximo 2 MB')
				.optional(),
			imagenesIds: z
				.array(
					z
						.file('Archivo inválido')
						.mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo imágenes')
						.max(2 * 1024 * 1024, 'Máximo 2 MB')
				)
				.max(2, 'Máximo 2 imágenes')
				.optional()
		})
		.refine((val) => val.nombre !== 'PROHIBIDO', 'Nombre reservado');

	it('Valibot: valida 1 archivo y múltiples archivos y restaura Id<"_storage"> con trim aplicado', async () => {
		const { ctx, deleted } = createMockCtx({
			st_cover: { size: 500_000, contentType: 'image/png' },
			st_1: { size: 120_000, contentType: 'image/webp' },
			st_2: { size: 800_000, contentType: 'image/jpeg; charset=binary' }
		});

		const res = await svexValid(ctx, productoValibot, {
			nombre: '  Laptop Pro  ',
			precio: 1500,
			portada: asId('st_cover'),
			imagenesIds: [asId('st_1'), asId('st_2')]
		});

		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toEqual({
				nombre: 'Laptop Pro',
				precio: 1500,
				portada: 'st_cover',
				imagenesIds: ['st_1', 'st_2']
			});
		}
		expect(deleted).toEqual([]);
	});

	it('Zod v4: valida 1 archivo y múltiples archivos y restaura Id<"_storage">', async () => {
		const { ctx, deleted } = createMockCtx({
			st_cover: { size: 500_000, contentType: 'image/png' },
			st_1: { size: 120_000, contentType: 'image/webp' }
		});

		const res = await svexValid(ctx, productoZod, {
			nombre: '  Monitor 4K  ',
			precio: 600,
			portada: asId('st_cover'),
			imagenesIds: [asId('st_1')]
		});

		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data.nombre).toBe('Monitor 4K');
			expect(res.data.portada).toBe('st_cover');
			expect(res.data.imagenesIds).toEqual(['st_1']);
		}
		expect(deleted).toEqual([]);
	});

	it('borra de _storage los archivos nuevos cuando falla tamaño, MIME o un campo de texto/refine', async () => {
		const { ctx, deleted } = createMockCtx({
			st_big: { size: 5 * 1024 * 1024, contentType: 'image/png' },
			st_ok: { size: 100_000, contentType: 'image/png' }
		});

		const res = await svexValid(ctx, productoValibot, {
			nombre: 'PROHIBIDO',
			precio: 100,
			portada: asId('st_ok'),
			imagenesIds: [asId('st_big')]
		});

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(isSvexValidationError(res.error)).toBe(true);
			expect(res.error.issues).toEqual(
				expect.arrayContaining([
					{ path: 'imagenesIds.0', message: 'Máximo 2 MB' },
					{ path: '$form', message: 'Nombre reservado' }
				])
			);
		}
		expect(deleted.sort()).toEqual(['st_big', 'st_ok']);
	});

	it('Zod v4: limpia TODOS los archivos subidos incluso cuando z.array(z.file()).max(2) hace short-circuit', async () => {
		const { ctx, deleted } = createMockCtx({
			st_1: { size: 100_000, contentType: 'image/png' },
			st_2: { size: 100_000, contentType: 'image/png' },
			st_3: { size: 100_000, contentType: 'image/png' }
		});

		const res = await svexValid(ctx, productoZod, {
			nombre: 'Cámara',
			precio: 500,
			imagenesIds: [asId('st_1'), asId('st_2'), asId('st_3')]
		});

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.issues).toEqual(
				expect.arrayContaining([{ path: 'imagenesIds', message: 'Máximo 2 imágenes' }])
			);
		}
		expect(deleted.sort()).toEqual(['st_1', 'st_2', 'st_3']);
	});

	it('respeta keepExisting al editar: borra solo los nuevos si falla validación', async () => {
		const { ctx, deleted } = createMockCtx({
			st_old: { size: 100_000, contentType: 'image/png' },
			st_new: { size: 100_000, contentType: 'image/png' }
		});

		const res = await svexValid(
			ctx,
			productoValibot,
			{
				nombre: 'x', // falla minLength
				precio: 20,
				imagenesIds: [asId('st_old'), asId('st_new')]
			},
			{ keepExisting: [asId('st_old')] }
		);

		expect(res.ok).toBe(false);
		expect(deleted).toEqual(['st_new']);
	});

	it('rechaza storageId inexistente sin intentar borrarlo y limpia los demás nuevos', async () => {
		const { ctx, deleted } = createMockCtx({
			st_valid: { size: 100_000, contentType: 'image/png' }
		});

		const res = await svexValid(ctx, productoValibot, {
			nombre: 'Teclado',
			precio: 80,
			imagenesIds: [asId('st_missing'), asId('st_valid')]
		});

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.issues).toEqual([
				{ path: 'imagenesIds.0', message: 'Archivo no encontrado o eliminado' }
			]);
		}
		expect(deleted).toEqual(['st_valid']);
	});

	it('seguridad: verifyFileOwnership y maxDeleteAgeMs bloquean borrado cruzado (IDOR)', async () => {
		const oldTime = Date.now() - 60 * 60 * 1000;
		const { ctx, deleted } = createMockCtx({
			st_victim: { size: 50_000, contentType: 'image/png', creationTime: oldTime },
			st_attacker: { size: 50_000, contentType: 'image/png', creationTime: Date.now() }
		});

		const res = await svexValid(
			ctx,
			productoValibot,
			{
				nombre: 'Producto',
				precio: 25,
				imagenesIds: [asId('st_victim'), asId('st_attacker')]
			},
			{
				verifyFileOwnership: (id) => id === 'st_attacker'
			}
		);

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.issues).toEqual([
				{ path: 'imagenesIds.0', message: 'No tienes permiso para usar este archivo' }
			]);
		}
		// st_victim JAMÁS se borra aunque falle la validación; st_attacker sí se limpia
		expect(deleted).toEqual(['st_attacker']);

		// También probamos maxDeleteAgeMs sobre archivos antiguos
		const { ctx: ctx2, deleted: deleted2 } = createMockCtx({
			st_historic: { size: 50_000, contentType: 'image/png', creationTime: oldTime },
			st_fresh: { size: 50_000, contentType: 'image/png', creationTime: Date.now() }
		});

		const res2 = await svexValid(
			ctx2,
			productoValibot,
			{
				nombre: 'x',
				precio: 10,
				imagenesIds: [asId('st_historic'), asId('st_fresh')]
			},
			{ maxDeleteAgeMs: 5 * 60 * 1000 }
		);
		expect(res2.ok).toBe(false);
		expect(deleted2).toEqual(['st_fresh']);
	});

	it('seguridad: sniffMime detecta SVG/HTML disfrazado de image/png y lo rechaza + borra', async () => {
		const fakePngSvg = new TextEncoder().encode(
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
		);
		const realPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

		const { ctx, deleted } = createMockCtx({
			st_spoofed: { size: fakePngSvg.byteLength, contentType: 'image/png', bytes: fakePngSvg },
			st_real: { size: realPng.byteLength, contentType: 'image/png', bytes: realPng }
		});

		const spoofRes = await svexValid(
			ctx,
			productoValibot,
			{ nombre: 'Avatar', precio: 10, portada: asId('st_spoofed') },
			{ sniffMime: true }
		);
		expect(spoofRes.ok).toBe(false);
		if (!spoofRes.ok) {
			expect(spoofRes.error.issues).toEqual([{ path: 'portada', message: 'Solo imágenes' }]);
		}
		expect(deleted).toEqual(['st_spoofed']);

		const realRes = await svexValid(
			ctx,
			productoValibot,
			{ nombre: 'Avatar Real', precio: 10, portada: asId('st_real') },
			{ sniffMime: true }
		);
		expect(realRes.ok).toBe(true);
	});

	it('funciona en V8 isolate sin globalThis.File instalando SvexVirtualFile shim', async () => {
		const originalFile = globalThis.File;
		const { ctx } = createMockCtx({
			st_iso: { size: 1024, contentType: 'image/png' }
		});

		try {
			// Simula V8 isolate sin globalThis.File
			Reflect.deleteProperty(globalThis, 'File');

			const resV = await svexValid(ctx, productoValibot, {
				nombre: 'Isolate Valibot',
				precio: 50,
				portada: asId('st_iso')
			});
			expect(resV.ok).toBe(true);

			const resZ = await svexValid(ctx, productoZod, {
				nombre: 'Isolate Zod',
				precio: 50,
				portada: asId('st_iso')
			});
			expect(resZ.ok).toBe(true);
		} finally {
			globalThis.File = originalFile;
		}
	});

	it('soporta hooks resolveFile/deleteFile y escape hatch files (extensión S3 v0.2+)', async () => {
		const { ctx } = createMockCtx();
		const externalDeleted: string[] = [];

		const res = await svexValid(
			ctx,
			productoZod,
			{
				nombre: 'S3 Item',
				precio: 40,
				portada: asId('s3://bucket/too-big.png')
			},
			{
				files: ['portada'],
				resolveFile: () => Promise.resolve({ size: 10 * 1024 * 1024, contentType: 'image/png' }),
				deleteFile: (id) => {
					externalDeleted.push(id);
					return Promise.resolve();
				}
			}
		);

		expect(res.ok).toBe(false);
		expect(externalDeleted).toEqual(['s3://bucket/too-big.png']);
	});
});

describe('svexCleanupFiles', () => {
	it('borra únicamente los storageId eliminados o reemplazados', async () => {
		const { ctx, deleted } = createMockCtx({
			a: { size: 10 },
			b: { size: 10 },
			c: { size: 10 }
		});

		await svexCleanupFiles(ctx, [asId('a'), asId('b'), asId('c')], [asId('b'), asId('d')]);
		expect(deleted.sort()).toEqual(['a', 'c']);
	});

	it('soporta ID único y valores undefined/null sin errores', async () => {
		const { ctx, deleted } = createMockCtx({ old_cover: { size: 10 } });
		await svexCleanupFiles(ctx, asId('old_cover'), undefined);
		expect(deleted).toEqual(['old_cover']);
	});
});

describe('Hardening avanzado en svexvalid/convex (sniffMime estricto, maxTotalBytes, SHA-256, sanitizeStrings, Pending Uploads y HTTP headers)', () => {
	const imgSchema = v.object({
		nombre: v.pipe(v.string(), v.trim(), v.minLength(2, 'Mínimo 2')),
		imagenesIds: v.optional(
			v.array(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/png', 'image/jpeg'], 'Solo PNG o JPG'),
					v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
				)
			)
		)
	});

	it('sniffMime estricto rechaza archivos vacíos (0 bytes), texto plano y SVG tras comentarios XML', async () => {
		const commentedSvg = new TextEncoder().encode('<!-- benig --><svg onload="alert(1)"/>');
		const plainJs = new TextEncoder().encode('console.log("pwn")');
		const { ctx, deleted } = createMockCtx({
			st_empty: { size: 0, contentType: 'image/png', bytes: new Uint8Array([]) },
			st_comment_svg: {
				size: commentedSvg.byteLength,
				contentType: 'image/png',
				bytes: commentedSvg
			},
			st_js: { size: plainJs.byteLength, contentType: 'image/jpeg', bytes: plainJs }
		});

		const r1 = await svexValid(
			ctx,
			imgSchema,
			{ nombre: 'Test', imagenesIds: [asId('st_empty')] },
			{ sniffMime: true }
		);
		expect(r1.ok).toBe(false);

		const r2 = await svexValid(
			ctx,
			imgSchema,
			{ nombre: 'Test', imagenesIds: [asId('st_comment_svg')] },
			{ sniffMime: true }
		);
		expect(r2.ok).toBe(false);

		const r3 = await svexValid(
			ctx,
			imgSchema,
			{ nombre: 'Test', imagenesIds: [asId('st_js')] },
			{ sniffMime: true }
		);
		expect(r3.ok).toBe(false);

		expect(deleted.sort()).toEqual(['st_comment_svg', 'st_empty', 'st_js']);
	});

	it('bloquea bypass de maxFiles con IDs duplicados, maxTotalBytes, meta.size corrupto y expectedSha256', async () => {
		const goodSha = 'b'.repeat(64);
		const { ctx, deleted } = createMockCtx({
			st_a: { size: 600_000, contentType: 'image/png', sha256: goodSha },
			st_b: { size: 600_000, contentType: 'image/png', sha256: 'c'.repeat(64) },
			st_inf: { size: Number.POSITIVE_INFINITY, contentType: 'image/png' }
		});

		// 1. Bypass de maxFiles con IDs duplicados
		const dupRes = await svexValid(
			ctx,
			imgSchema,
			{ nombre: 'Dup', imagenesIds: Array.from({ length: 10 }, () => asId('st_a')) },
			{ maxFiles: 5 }
		);
		expect(dupRes.ok).toBe(false);

		// 2. maxTotalBytes excedido -> borra los nuevos
		const budgetRes = await svexValid(
			ctx,
			imgSchema,
			{ nombre: 'Budget', imagenesIds: [asId('st_a'), asId('st_b')] },
			{ maxTotalBytes: 1_000_000 }
		);
		expect(budgetRes.ok).toBe(false);
		expect(deleted.sort()).toEqual(['st_a', 'st_b']);

		// 3. expectedSha256 + sanitizeStrings
		const { ctx: ctx2, deleted: del2 } = createMockCtx({
			st_hash: { size: 500, contentType: 'image/png', sha256: goodSha }
		});
		const badHash = await svexValid(
			ctx2,
			imgSchema,
			{ nombre: 'Hash', imagenesIds: [asId('st_hash')] },
			{ expectedSha256: { st_hash: 'd'.repeat(64) } }
		);
		expect(badHash.ok).toBe(false);
		expect(del2).toEqual(['st_hash']);

		const { ctx: ctx3 } = createMockCtx({
			st_hash_ok: { size: 500, contentType: 'image/png', sha256: goodSha },
			st_corrupt: { size: Number.POSITIVE_INFINITY, contentType: 'image/png' }
		});
		const goodRes = await svexValid(
			ctx3,
			imgSchema,
			{ nombre: 'Café\u0000\u202E  ', imagenesIds: [asId('st_hash_ok')] },
			{ expectedSha256: { st_hash_ok: goodSha }, sanitizeStrings: true }
		);
		expect(goodRes.ok).toBe(true);
		if (goodRes.ok) {
			expect(goodRes.data.nombre).toBe('Café');
		}

		const corruptRes = await svexValid(ctx3, imgSchema, {
			nombre: 'Corrupt',
			imagenesIds: [asId('st_corrupt')]
		});
		expect(corruptRes.ok).toBe(false);
	});

	it('Pending Uploads: svexRegisterUpload + svexCreateUploadGuard + svexPurgeOrphanUploads previenen IDOR y limpian huérfanos', async () => {
		const storage = new Map<string, MockFileEntry>(
			Object.entries({
				st_alice: { size: 1000, contentType: 'image/png' },
				st_orphan: { size: 1000, contentType: 'image/png' }
			})
		);
		const deletedStorage: string[] = [];
		const rows = new Map<string, SvexUploadRecord>();
		let rowSeq = 1;

		const uploadsCtx: SvexUploadGuardMutationCtx = {
			db: {
				system: {
					get: (_t, id) => {
						const f = storage.get(id);
						return Promise.resolve(
							f
								? { _id: id, size: f.size, contentType: f.contentType, _creationTime: Date.now() }
								: null
						);
					}
				},
				query: () => ({
					withIndex: (
						_idx: string,
						rangeFn: (q: {
							eq: (f: string, v: unknown) => unknown;
							lt: (f: string, v: unknown) => unknown;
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
				insert: (_table: never, val: never) => {
					const _id = `up_${rowSeq++}`;
					rows.set(_id, { _id, ...(val as Omit<SvexUploadRecord, '_id'>) });
					return Promise.resolve(_id);
				},
				patch: (_table: never, id: never, val: never) => {
					const prev = rows.get(id);
					if (prev) rows.set(id, { ...prev, ...(val as Partial<SvexUploadRecord>) });
					return Promise.resolve();
				},
				delete: (_table: never, id: never) => {
					rows.delete(id);
					return Promise.resolve();
				}
			},
			storage: {
				delete: (id) => {
					deletedStorage.push(id);
					storage.delete(id);
					return Promise.resolve();
				}
			}
		};

		// Alice registra su upload
		await svexRegisterUpload(uploadsCtx, { storageId: asId('st_alice'), ownerId: 'alice' });

		// Bob intenta secuestrar el registro -> falla
		await expect(
			svexRegisterUpload(uploadsCtx, { storageId: asId('st_alice'), ownerId: 'bob' })
		).rejects.toThrow(ConvexError);

		// Bob intenta borrar el archivo de Alice enviando un nombre inválido -> BLOQUEADO y archivo de Alice INTACTO
		const bobGuard = svexCreateUploadGuard(uploadsCtx, { ownerId: 'bob' });
		const attackRes = await svexValid(
			uploadsCtx,
			imgSchema,
			{ nombre: 'x', imagenesIds: [asId('st_alice')] },
			bobGuard
		);
		expect(attackRes.ok).toBe(false);
		expect(deletedStorage).toEqual([]);
		expect(storage.has('st_alice')).toBe(true);

		// Alice guarda legítimamente y reclama su archivo
		const aliceGuard = svexCreateUploadGuard(uploadsCtx, { ownerId: 'alice' });
		const okRes = await svexValid(
			uploadsCtx,
			imgSchema,
			{ nombre: 'Producto Alice', imagenesIds: [asId('st_alice')] },
			aliceGuard
		);
		expect(okRes.ok).toBe(true);
		if (okRes.ok) {
			await aliceGuard.markClaimed(okRes.data.imagenesIds);
		}

		// Crear un upload huérfano vencido y ejecutar cron svexPurgeOrphanUploads
		await svexRegisterUpload(uploadsCtx, { storageId: asId('st_orphan'), ownerId: 'alice' });
		for (const row of rows.values()) {
			if (row.storageId === 'st_orphan') {
				row.createdAt = Date.now() - 60 * 60 * 1000;
			}
		}

		const purged = await svexPurgeOrphanUploads(uploadsCtx, { olderThanMs: 10 * 60 * 1000 });
		expect(purged).toEqual({ purgedCount: 1, storageIds: ['st_orphan'] });
		expect(storage.has('st_orphan')).toBe(false);
		expect(storage.has('st_alice')).toBe(true);
	});

	it('svexFileResponseHeaders protege contra XSS y CRLF/BiDi en Content-Disposition', () => {
		const svgHeaders = svexFileResponseHeaders('image/svg+xml', '../evil\r\n"x\u202E.svg', {
			inline: true
		});
		expect(svgHeaders['Content-Type']).toBe('application/octet-stream');
		expect(svgHeaders['Content-Disposition']).toMatch(/^attachment; filename="/);
		expect(svgHeaders['X-Content-Type-Options']).toBe('nosniff');
		expect(svgHeaders['Content-Security-Policy']).toContain('sandbox');

		const pngInline = svexFileResponseHeaders('image/png', 'foto.png', { inline: true });
		expect(pngInline['Content-Type']).toBe('image/png');
		expect(pngInline['Content-Disposition']).toBe(
			`inline; filename="foto.png"; filename*=UTF-8''foto.png`
		);
	});
});

describe('API simplificada (createSvex, guard integrado, res.commit/fail, solo archivos y optimizaciones)', () => {
	const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

	function createUploadsHarness(
		initialFiles: Record<string, MockFileEntry>,
		subject: string | null = 'user-alice'
	) {
		const rows = new Map<string, SvexUploadRecord>();
		let seq = 0;
		const storage = new Map<string, MockFileEntry>(Object.entries(initialFiles));
		const deletedStorage: string[] = [];
		const storageGetSpy = vi.fn((id: GenericId<'_storage'>) => {
			const entry = storage.get(id);
			if (!entry) return Promise.resolve(null);
			const bytes = entry.bytes ?? new Uint8Array([]);
			const copy = new Uint8Array(bytes.byteLength);
			copy.set(bytes);
			return Promise.resolve(new Blob([copy], { type: entry.contentType ?? '' }));
		});
		const authSpy = vi.fn(() => Promise.resolve(subject ? { subject } : null));

		const ctx: SvexUploadGuardMutationCtx = {
			auth: { getUserIdentity: authSpy },
			db: {
				system: {
					get: (_table, id) => {
						const meta = storage.get(id);
						if (!meta) return Promise.resolve(null);
						return Promise.resolve({
							_id: id,
							size: meta.size,
							contentType: meta.contentType,
							sha256: meta.sha256,
							_creationTime: meta.creationTime ?? Date.now()
						});
					}
				},
				query: () => ({
					withIndex: (_idx: string, rangeFn: (q: unknown) => unknown) => {
						let eqStorageId: string | undefined;
						const builder = {
							eq(field: string, val: unknown) {
								if (field === 'storageId') eqStorageId = String(val);
								return builder;
							},
							lt() {
								return builder;
							}
						};
						rangeFn(builder);
						return {
							first: () => {
								for (const row of rows.values()) {
									if (eqStorageId !== undefined && row.storageId === eqStorageId) {
										return Promise.resolve(row);
									}
								}
								return Promise.resolve(null);
							},
							take: () => Promise.resolve(Array.from(rows.values()))
						};
					}
				}),
				insert: (_table: never, value: never) => {
					const id = `row_${++seq}`;
					rows.set(id, { _id: id, ...(value as Omit<SvexUploadRecord, '_id'>) });
					return Promise.resolve(id);
				},
				patch: (_table: never, id: never, value: never) => {
					const current = rows.get(id);
					if (current) rows.set(id, { ...current, ...(value as Partial<SvexUploadRecord>) });
					return Promise.resolve();
				},
				delete: (_table: never, id: never) => {
					rows.delete(id);
					return Promise.resolve();
				}
			},
			storage: {
				delete: (id) => {
					deletedStorage.push(id);
					storage.delete(id);
					return Promise.resolve();
				},
				get: storageGetSpy
			}
		};

		return { ctx, rows, storage, deletedStorage, storageGetSpy, authSpy };
	}

	it('createSvex({ guard: true, sniffMime: true }) activa auth + guard + res.fail() + res.commit() automáticamente', async () => {
		const svex = createSvex({ guard: true, sniffMime: true });
		const schema = v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(3)),
			imagenesIds: v.optional(
				v.array(v.pipe(v.file(), v.mimeType(['image/png']), v.maxSize(1024 * 1024)))
			)
		});

		const { ctx, rows, storage, deletedStorage, storageGetSpy, authSpy } = createUploadsHarness(
			{
				st_old: { size: 500, contentType: 'image/png', sha256: 'a'.repeat(64), bytes: PNG_BYTES },
				st_new: { size: 600, contentType: 'image/png', sha256: 'b'.repeat(64), bytes: PNG_BYTES },
				st_dup: { size: 600, contentType: 'image/png', sha256: 'c'.repeat(64), bytes: PNG_BYTES }
			},
			'alice'
		);

		await svexRegisterUpload(ctx, {
			storageId: asId('st_old'),
			ownerId: 'alice',
			filename: 'old.png'
		});
		await svexRegisterUpload(ctx, {
			storageId: asId('st_new'),
			ownerId: 'alice',
			filename: 'new.png'
		});
		await svexRegisterUpload(ctx, {
			storageId: asId('st_dup'),
			ownerId: 'alice',
			filename: '../evil\u202Edup.png'
		});

		// Verificar que svexRegisterUpload guardó metadatos verificados en servidor
		const dupRow = Array.from(rows.values()).find((r) => r.storageId === 'st_dup');
		expect(dupRow?.size).toBe(600);
		expect(dupRow?.sha256).toBe('c'.repeat(64));
		expect(dupRow?.declaredMime).toBe('image/png');
		expect(dupRow?.detectedMime).toBe('image/png');
		expect(dupRow?.filename).toBe('evildup.png');

		// 1. Edición que falla por regla de negocio (`res.fail`): borra SOLO st_dup, preserva st_old
		// Optimización: como svexRegisterUpload ya cacheó detectedMime y size/sha256 coinciden,
		// svex.check hace 0 llamadas adicionales a ctx.storage.get()
		storageGetSpy.mockClear();
		const dupRes = await svex.valid(
			ctx,
			schema,
			{ nombre: 'Duplicado', imagenesIds: [asId('st_old'), asId('st_dup')] },
			{ keepExisting: [asId('st_old')] }
		);
		expect(dupRes.ok).toBe(true);
		expect(storageGetSpy).not.toHaveBeenCalled();

		if (dupRes.ok) {
			const payload = await dupRes.fail('nombre', 'Ya existe');
			expect(payload).toEqual({
				__svex: 'validation',
				issues: [{ path: 'nombre', message: 'Ya existe' }]
			});
		}
		expect(deletedStorage).toEqual(['st_dup']);
		expect(storage.has('st_old')).toBe(true);

		// 2. Edición exitosa reemplazando st_old por st_new -> res.commit() borra st_old y marca st_new claimed
		const editRes = await svex.valid(
			ctx,
			schema,
			{ nombre: 'Actualizado', imagenesIds: [asId('st_new')] },
			{ keepExisting: [asId('st_old')] }
		);
		expect(editRes.ok).toBe(true);
		if (editRes.ok) {
			await editRes.commit();
		}
		expect(storage.has('st_old')).toBe(false);
		expect(storage.has('st_new')).toBe(true);
		const stNewRow = Array.from(rows.values()).find((r) => r.storageId === 'st_new');
		expect(stNewRow?.status).toBe('claimed');

		// 3. Editar quitando TODAS las imágenes (`imagenesIds: []`) -> res.commit() limpia st_new
		const clearRes = await svex.valid(
			ctx,
			schema,
			{ nombre: 'Sin imágenes', imagenesIds: [] },
			{ keepExisting: [asId('st_new')] }
		);
		expect(clearRes.ok).toBe(true);
		if (clearRes.ok) {
			await clearRes.commit();
		}
		expect(storage.has('st_new')).toBe(false);

		// 4. Fast-path sin archivos ni keepExisting: 0 llamadas a ctx.auth.getUserIdentity()
		authSpy.mockClear();
		const textOnly = await svex.valid(ctx, schema, { nombre: 'Solo texto' });
		expect(textOnly.ok).toBe(true);
		expect(authSpy).not.toHaveBeenCalled();
	});

	it('sanea strings por defecto en svexValid(schema, input) y permite desactivarlo con sanitizeStrings: false', async () => {
		const schema = v.object({ texto: v.string() });
		const clean = await svexValid(schema, { texto: 'hola\u0000\u202Emundo' });
		expect(clean.texto).toBe('holamundo');

		const raw = await svexValid(schema, { texto: 'hola\u202Emundo' }, { sanitizeStrings: false });
		expect(raw.texto).toBe('hola\u202Emundo');
	});

	it('soporta esquemas de SOLO archivos (1 archivo Valibot y múltiples Zod v4) + omite storage.get en 0 bytes', async () => {
		const svex = createSvex({ sniffMime: true });
		const soloValibot = v.object({
			archivoId: v.pipe(v.file(), v.mimeType(['image/png'], 'Solo PNG'), v.maxSize(1024 * 1024))
		});
		const soloZod = z.object({
			fotos: z
				.array(z.file().mime(['image/png'], 'Solo PNG'))
				.min(1)
				.max(2)
		});

		const { ctx, storageGetSpy, deletedStorage } = createUploadsHarness({
			st_png1: { size: 500, contentType: 'image/png', bytes: PNG_BYTES },
			st_png2: { size: 600, contentType: 'image/png', bytes: PNG_BYTES },
			st_zero: { size: 0, contentType: 'image/png', bytes: new Uint8Array([]) }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_png1') });
		await svexRegisterUpload(ctx, { storageId: asId('st_png2') });
		await svexRegisterUpload(ctx, { storageId: asId('st_zero') });

		// Archivo único Valibot válido
		const r1 = await svex.valid(ctx, soloValibot, { archivoId: asId('st_png1') });
		expect(r1.ok).toBe(true);
		if (r1.ok) expect(r1.data.archivoId).toBe('st_png1');

		// Array solo archivos Zod v4 válido
		const r2 = await svex.valid(ctx, soloZod, { fotos: [asId('st_png1'), asId('st_png2')] });
		expect(r2.ok).toBe(true);
		if (r2.ok) expect(r2.data.fotos).toEqual(['st_png1', 'st_png2']);

		// Archivo vacío de 0 bytes rechazado SIN invocar ctx.storage.get()
		storageGetSpy.mockClear();
		const rZero = await svex.valid(ctx, soloValibot, { archivoId: asId('st_zero') });
		expect(rZero.ok).toBe(false);
		expect(storageGetSpy).not.toHaveBeenCalled();
		expect(deletedStorage).toContain('st_zero');

		// svexReturn y svexTables exportan definiciones válidas de Convex
		expect(svexReturn()).toBeDefined();
		expect(svexTables.svex_upload_guard).toBeDefined();
	});

	it('guard activo por defecto protege archivos ajenos en _storage (NUNCA borra archivos no registrados) y permite { guard: false }', async () => {
		const schema = v.object({
			nombre: v.pipe(v.string(), v.trim(), v.minLength(3)),
			imagenesIds: v.optional(
				v.array(v.pipe(v.file(), v.mimeType(['image/png']), v.maxSize(1024 * 1024)))
			)
		});

		const { ctx, rows, storage, deletedStorage } = createUploadsHarness(
			{
				st_external_job: { size: 500, contentType: 'image/png', bytes: PNG_BYTES },
				st_registered_pending: { size: 500, contentType: 'image/png', bytes: PNG_BYTES }
			},
			'alice'
		);

		// Solo registramos el archivo subido vía svexvalid; st_external_job fue subido directo a Convex por un cron/action
		await svexRegisterUpload(ctx, { storageId: asId('st_registered_pending') });

		// 1. Fallo de validación: borra st_registered_pending, PERO JAMÁS toca st_external_job
		const failRes = await svexValid(ctx, schema, {
			nombre: 'x',
			imagenesIds: [asId('st_external_job'), asId('st_registered_pending')]
		});
		expect(failRes.ok).toBe(false);
		expect(deletedStorage).toEqual(['st_registered_pending']);
		expect(storage.has('st_external_job')).toBe(true);

		// 2. res.fail() por regla de negocio: tampoco borra st_external_job
		const okCheck = await svexValid(ctx, schema, {
			nombre: 'Valido',
			imagenesIds: [asId('st_external_job')]
		});
		expect(okCheck.ok).toBe(true);
		if (okCheck.ok) {
			await okCheck.fail('nombre', 'Duplicado');
		}
		expect(storage.has('st_external_job')).toBe(true);

		// 3. svexPurgeOrphanUploads nunca escanea _storage ni toca st_external_job
		const purge = await svexPurgeOrphanUploads(ctx, { olderThanMs: 0 });
		expect(purge.storageIds).not.toContain('st_external_job');
		expect(storage.has('st_external_job')).toBe(true);

		// 4. svexDeleteFiles borra tanto de _storage como de svex_upload_guard
		await svexRegisterUpload(ctx, { storageId: asId('st_external_job') });
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_external_job')).toBe(true);
		await svexDeleteFiles(ctx, asId('st_external_job'));
		expect(storage.has('st_external_job')).toBe(false);
		expect(Array.from(rows.values()).some((r) => r.storageId === 'st_external_job')).toBe(false);

		// 5. Opt-out explícito { guard: false } evita consultar svex_upload_guard
		const { ctx: noGuardCtx, deletedStorage: noGuardDeleted } = createUploadsHarness(
			{ st_optout: { size: 500, contentType: 'image/png', bytes: PNG_BYTES } },
			'alice'
		);
		const querySpy = vi.spyOn(noGuardCtx.db, 'query');
		const optOutRes = await svexValid(
			noGuardCtx,
			schema,
			{ nombre: 'x', imagenesIds: [asId('st_optout')] },
			{ guard: false }
		);
		expect(optOutRes.ok).toBe(false);
		expect(querySpy).not.toHaveBeenCalled();
		expect(noGuardDeleted).toEqual(['st_optout']);
	});

	it('lanza mensaje claro si falta la tabla svex_upload_guard en schema.ts y reutiliza detectedMime para SVG spoofed', async () => {
		const schema = v.object({
			archivoId: v.pipe(v.file(), v.mimeType(['image/png'], 'Solo PNG'))
		});

		// 1. SVG spoofed registrado -> svexRegisterUpload guarda detectedMime: 'image/svg+xml'
		// y svexValid lo rechaza SIN volver a llamar ctx.storage.get()
		const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
		const { ctx, rows, storageGetSpy, deletedStorage } = createUploadsHarness({
			st_svg: { size: svgBytes.byteLength, contentType: 'image/png', bytes: svgBytes }
		});
		await svexRegisterUpload(ctx, { storageId: asId('st_svg'), filename: 'avatar.png' });
		const svgRow = Array.from(rows.values()).find((r) => r.storageId === 'st_svg');
		expect(svgRow?.declaredMime).toBe('image/png');
		expect(svgRow?.detectedMime).toBe('image/svg+xml');

		storageGetSpy.mockClear();
		const resSvg = await svexValid(ctx, schema, { archivoId: asId('st_svg') });
		expect(resSvg.ok).toBe(false);
		expect(storageGetSpy).not.toHaveBeenCalled();
		expect(deletedStorage).toEqual(['st_svg']);

		// 2. Error claro si falta la tabla svex_upload_guard
		const { ctx: missingTableCtx } = createUploadsHarness({
			st_x: { size: 500, contentType: 'image/png', bytes: PNG_BYTES }
		});
		missingTableCtx.db.query = () => {
			throw new Error('Table "svex_upload_guard" does not exist');
		};
		await expect(svexValid(missingTableCtx, schema, { archivoId: asId('st_x') })).rejects.toThrow(
			/\.\.\.svexTables.*guard: false/
		);
	});
});

describe('v0.2.0: svexPurgeOrphansReturn y keepExistingMode: "preserve-when-omitted"', () => {
	const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

	function createPatchHarness(initialFiles: Record<string, MockFileEntry>) {
		const rows = new Map<string, SvexUploadRecord>();
		let seq = 0;
		const storage = new Map<string, MockFileEntry>(Object.entries(initialFiles));
		const deletedStorage: string[] = [];

		const ctx: SvexUploadGuardMutationCtx = {
			auth: { getUserIdentity: () => Promise.resolve({ subject: 'alice' }) },
			db: {
				system: {
					get: (_table, id) => {
						const meta = storage.get(id);
						if (!meta) return Promise.resolve(null);
						return Promise.resolve({
							_id: id,
							size: meta.size,
							contentType: meta.contentType,
							sha256: meta.sha256,
							_creationTime: meta.creationTime ?? Date.now()
						});
					}
				},
				query: () => ({
					withIndex: (_idx: string, rangeFn: (q: unknown) => unknown) => {
						let eqStorageId: string | undefined;
						const builder = {
							eq(field: string, val: unknown) {
								if (field === 'storageId') eqStorageId = String(val);
								return builder;
							},
							lt() {
								return builder;
							}
						};
						rangeFn(builder);
						return {
							first: () => {
								for (const row of rows.values()) {
									if (eqStorageId !== undefined && row.storageId === eqStorageId) {
										return Promise.resolve(row);
									}
								}
								return Promise.resolve(null);
							},
							take: () => Promise.resolve(Array.from(rows.values()))
						};
					}
				}),
				insert: (_table: never, value: never) => {
					const id = `row_${++seq}`;
					rows.set(id, { _id: id, ...(value as Omit<SvexUploadRecord, '_id'>) });
					return Promise.resolve(id);
				},
				patch: (_table: never, id: never, value: never) => {
					const current = rows.get(id);
					if (current) rows.set(id, { ...current, ...(value as Partial<SvexUploadRecord>) });
					return Promise.resolve();
				},
				delete: (_table: never, id: never) => {
					rows.delete(id);
					return Promise.resolve();
				}
			},
			storage: {
				delete: (id) => {
					deletedStorage.push(id);
					storage.delete(id);
					return Promise.resolve();
				},
				get: (id) => {
					const entry = storage.get(id);
					if (!entry) return Promise.resolve(null);
					const bytes = entry.bytes ?? new Uint8Array([]);
					const copy = new Uint8Array(bytes.byteLength);
					copy.set(bytes);
					return Promise.resolve(new Blob([copy], { type: entry.contentType ?? '' }));
				}
			}
		};

		return { ctx, rows, storage, deletedStorage };
	}

	it('svexPurgeOrphansReturn exporta validador compatible con svexPurgeOrphanUploads', () => {
		expect(svexPurgeOrphansReturn).toBeDefined();
		expect(svexPurgeOrphansReturn.kind).toBe('object');
		expect(Object.keys(svexPurgeOrphansReturn.fields).sort()).toEqual([
			'purgedCount',
			'storageIds'
		]);
	});

	it('keepExistingMode: "preserve-when-omitted" conserva archivo previo al omitir campo opcional, pero borra si se reemplaza o vacía []', async () => {
		const receiptSchema = v.object({
			manualReference: v.pipe(v.string(), v.trim(), v.minLength(3)),
			tags: v.optional(v.array(v.string())),
			receiptFileId: v.optional(v.pipe(v.file(), v.mimeType(['image/png']))),
			galeriaIds: v.optional(v.array(v.pipe(v.file(), v.mimeType(['image/png']))))
		});

		const { ctx, storage, deletedStorage } = createPatchHarness({
			st_receipt: { size: 300, contentType: 'image/png', bytes: PNG_BYTES },
			st_receipt_new: { size: 320, contentType: 'image/png', bytes: PNG_BYTES },
			st_gal_1: { size: 300, contentType: 'image/png', bytes: PNG_BYTES }
		});
		for (const id of ['st_receipt', 'st_receipt_new', 'st_gal_1']) {
			await svexRegisterUpload(ctx, { storageId: asId(id) });
		}

		// 1. Actualización parcial de solo texto (y tags: [] que NO es archivo) -> conserva st_receipt
		const textPatch = await svexValid(
			ctx,
			receiptSchema,
			{ manualReference: 'NEW-REF', tags: [] },
			{ keepExisting: asId('st_receipt'), keepExistingMode: 'preserve-when-omitted' },
			(data) => {
				expect(data.manualReference).toBe('NEW-REF');
				expect(data.receiptFileId).toBeUndefined();
				return svexMsg('Referencia actualizada');
			}
		);
		expect(isSvexMessage(textPatch)).toBe(true);
		expect(storage.has('st_receipt')).toBe(true);
		expect(deletedStorage).toEqual([]);

		// 2. Modo por defecto ('replace') sigue borrando st_receipt si se omite el campo (100% retrocompatible)
		const defaultReplace = await svexValid(
			ctx,
			receiptSchema,
			{ manualReference: 'REPLACE-DEFAULT' },
			{ keepExisting: asId('st_receipt') },
			() => svexMsg('Reemplazado')
		);
		expect(isSvexMessage(defaultReplace)).toBe(true);
		expect(storage.has('st_receipt')).toBe(false);
		expect(deletedStorage).toEqual(['st_receipt']);

		// 3. Con 'preserve-when-omitted', enviar galeriaIds: [] (vaciado explícito) SÍ borra st_gal_1
		const explicitClear = await svexValid(
			ctx,
			receiptSchema,
			{ manualReference: 'CLEAR-GAL', galeriaIds: [] },
			{ keepExisting: [asId('st_gal_1')], keepExistingMode: 'preserve-when-omitted' },
			() => svexMsg('Galería vaciada')
		);
		expect(isSvexMessage(explicitClear)).toBe(true);
		expect(storage.has('st_gal_1')).toBe(false);
		expect(deletedStorage).toEqual(['st_receipt', 'st_gal_1']);

		// 4. Con 'preserve-when-omitted', reemplazar por st_new borra el anterior y reclama el nuevo
		const {
			ctx: ctx2,
			storage: s2,
			deletedStorage: del2
		} = createPatchHarness({
			st_old: { size: 300, contentType: 'image/png', bytes: PNG_BYTES },
			st_new: { size: 300, contentType: 'image/png', bytes: PNG_BYTES }
		});
		await svexRegisterUpload(ctx2, { storageId: asId('st_old') });
		await svexRegisterUpload(ctx2, { storageId: asId('st_new') });
		const replaced = await svexValid(
			ctx2,
			receiptSchema,
			{ manualReference: 'SWAP-FILE', receiptFileId: asId('st_new') },
			{ keepExisting: asId('st_old'), keepExistingMode: 'preserve-when-omitted' },
			() => svexMsg('Archivo reemplazado')
		);
		expect(isSvexMessage(replaced)).toBe(true);
		expect(s2.has('st_old')).toBe(false);
		expect(s2.has('st_new')).toBe(true);
		expect(del2).toEqual(['st_old']);
	});
});
