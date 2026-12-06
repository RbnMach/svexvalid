import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConvexHttpClient } from 'convex/browser';
import { ConvexError, type GenericId, type Value } from 'convex/values';
import { api } from '../../src/convex/_generated/api.js';
import { isSvexMessage, isSvexValidationError } from '../../src/lib/convex/index.js';

function loadEnvLocal(): Record<string, string> {
	const envPath = join(process.cwd(), '.env.local');
	if (!existsSync(envPath)) return {};
	const out: Record<string, string> = {};
	for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;
		const eq = trimmed.indexOf('=');
		if (eq === -1) continue;
		const key = trimmed.slice(0, eq).trim();
		const val = trimmed.slice(eq + 1).trim();
		out[key] = val;
	}
	return out;
}

const env = loadEnvLocal();
const CONVEX_URL = env.PUBLIC_CONVEX_URL ?? env.CONVEX_SELF_HOSTED_URL ?? '';
const CONVEX_SITE_URL = env.PUBLIC_CONVEX_SITE_URL ?? '';

// PNG mínimo válido de ~100 bytes (cabecera PNG real + relleno)
function makeRealPngBytes(extraByte = 0, padBytes = 64): Uint8Array {
	const header = [
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
	];
	const buf = new Uint8Array(header.length + padBytes);
	buf.set(header, 0);
	buf.fill(extraByte & 0xff, header.length);
	return buf;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	const digest = await crypto.subtle.digest('SHA-256', copy);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function uploadRealFile(
	client: ConvexHttpClient,
	bytes: Uint8Array,
	contentType: string
): Promise<GenericId<'_storage'>> {
	const uploadUrl = await client.mutation(api.svex_upload_guard.generarUrlSubida, {});
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	const response = await fetch(uploadUrl, {
		method: 'POST',
		headers: { 'Content-Type': contentType },
		body: copy
	});
	expect(response.ok, `Upload failed HTTP ${response.status}`).toBe(true);
	const json = (await response.json()) as { storageId: GenericId<'_storage'> };
	return json.storageId;
}

const RUN_ID = `svex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

describe.skipIf(!CONVEX_URL)('Pruebas reales en vivo contra Convex (.env.local)', () => {
	const client = new ConvexHttpClient(CONVEX_URL);
	const createdProductIds: GenericId<'test_productos'>[] = [];
	const createdTareaIds: GenericId<'test_tareas'>[] = [];
	const createdPerfilIds: GenericId<'test_perfiles'>[] = [];

	afterAll(async () => {
		for (const id of createdProductIds) {
			try {
				await client.mutation(api.test_productos.eliminar, { id });
			} catch {
				// Ya eliminado por el test
			}
		}
		for (const id of createdTareaIds) {
			try {
				await client.mutation(api.test_tareas.eliminar, { id });
			} catch {
				// Ya eliminado por el test
			}
		}
		for (const id of createdPerfilIds) {
			try {
				await client.mutation(api.test_perfiles.eliminar, { id });
			} catch {
				// Ya eliminado por el test
			}
		}
		// Purgar cualquier upload pendiente de prueba
		try {
			await client.mutation(api.svex_upload_guard.purgarHuerfanosPrueba, { olderThanMs: 0 });
		} catch {
			// Ignorar
		}
	});

	it('tareas (Zod v4 + svexValid sin archivos): lanza ConvexError, sanea BiDi/null-bytes y hace CRUD completo', async () => {
		// 1. Validación fallida -> ConvexError con __svex: 'validation'
		let caught: unknown;
		try {
			await client.mutation(api.test_tareas.crear, {
				texto: 'a',
				prioridad: 'alta',
				isCompleted: false
			});
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(ConvexError);
		const errData = (caught as ConvexError<Value>).data;
		expect(isSvexValidationError(errData)).toBe(true);
		if (isSvexValidationError(errData)) {
			expect(errData.issues[0]?.path).toBe('texto');
		}

		// 2. Creación válida con bytes nulos y BiDi override -> saneado y persistido
		const res = await client.mutation(api.test_tareas.crear, {
			texto: `  [${RUN_ID}] Tarea\u0000\u202E segura  `,
			prioridad: 'alta',
			isCompleted: false
		});
		expect(isSvexMessage(res)).toBe(true);
		const tareaId = res.data?.id;
		expect(tareaId).toBeDefined();
		if (!tareaId) return;
		createdTareaIds.push(tareaId);

		const lista = await client.query(api.test_tareas.listar, {});
		const saved = lista.find((t) => t._id === tareaId);
		expect(saved?.texto).toBe(`[${RUN_ID}] Tarea segura`);
		expect(saved?.isCompleted).toBe(false);

		// 3. Toggle y eliminación
		const toggled = await client.mutation(api.test_tareas.toggle, { id: tareaId });
		expect(toggled.data?.isCompleted).toBe(true);
		await client.mutation(api.test_tareas.eliminar, { id: tareaId });
	});

	it('productos (Valibot v1 + múltiples PNG reales + SHA-256 + edición keepExisting + svexCleanupFiles)', async () => {
		const owner = `alice-${RUN_ID}`;
		const png1 = makeRealPngBytes(1, 200);
		const png2 = makeRealPngBytes(2, 200);
		const [st1, st2, hash1, hash2] = await Promise.all([
			uploadRealFile(client, png1, 'image/png'),
			uploadRealFile(client, png2, 'image/png'),
			sha256Hex(png1),
			sha256Hex(png2)
		]);

		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: st1,
			ownerId: owner,
			filename: 'cafe-1.png'
		});
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: st2,
			ownerId: owner,
			filename: 'cafe-2.png'
		});

		// Verificar que svex_upload_guard almacenó metadatos verificados en servidor
		const recientes = await client.query(api.svex_upload_guard.listarRecientes, {});
		const st1Guard = recientes.find((r) => r.storageId === st1);
		expect(st1Guard?.detectedMime).toBe('image/png');
		expect(st1Guard?.declaredMime).toBe('image/png');
		expect(st1Guard?.size).toBe(png1.byteLength);
		expect(st1Guard?.filename).toBe('cafe-1.png');
		expect(st1Guard?.sha256).toBeTruthy();

		const nombreProd = `[${RUN_ID}] Café Premium`;
		const created = await client.mutation(api.test_productos.crear, {
			nombre: `  ${nombreProd}\u0000\u202E  `,
			precio: 29.5,
			imagenesIds: [st1, st2],
			ownerId: owner,
			expectedSha256: { [st1]: hash1, [st2]: hash2 }
		});

		expect(isSvexMessage(created)).toBe(true);
		if (!isSvexMessage(created) || !created.data?.id) {
			throw new Error('Se esperaba creación exitosa');
		}
		const prodId = created.data.id;
		createdProductIds.push(prodId);

		// Verificar que el duplicado rechaza Y borra la imagen nueva subida
		const stDup = await uploadRealFile(client, makeRealPngBytes(3), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: stDup,
			ownerId: owner
		});
		const dupRes = await client.mutation(api.test_productos.crear, {
			nombre: nombreProd,
			precio: 15,
			imagenesIds: [stDup],
			ownerId: owner
		});
		expect(isSvexValidationError(dupRes)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stDup })).toBe(
			false
		);

		// Edición fallida: mantiene st1 y st2 (keepExisting), pero BORRA stFail recién subido
		const stFail = await uploadRealFile(client, makeRealPngBytes(4), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: stFail,
			ownerId: owner
		});
		const badEdit = await client.mutation(api.test_productos.editar, {
			id: prodId,
			nombre: 'x', // falla minLength(3)
			precio: 29.5,
			imagenesIds: [st1, st2, stFail],
			ownerId: owner
		});
		expect(isSvexValidationError(badEdit)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: st1 })).toBe(
			true
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: st2 })).toBe(
			true
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stFail })).toBe(
			false
		);

		// Edición válida: conserva st1, reemplaza st2 por stNew -> st2 se limpia automáticamente
		const stNew = await uploadRealFile(client, makeRealPngBytes(5), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: stNew,
			ownerId: owner
		});
		const okEdit = await client.mutation(api.test_productos.editar, {
			id: prodId,
			nombre: `${nombreProd} Editado`,
			precio: 35,
			imagenesIds: [st1, stNew],
			ownerId: owner
		});
		expect(isSvexMessage(okEdit)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: st1 })).toBe(
			true
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stNew })).toBe(
			true
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: st2 })).toBe(
			false
		);

		// Eliminar producto -> limpia st1 y stNew de _storage
		await client.mutation(api.test_productos.eliminar, { id: prodId });
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: st1 })).toBe(
			false
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stNew })).toBe(
			false
		);
	});

	it('Zod v4 en Convex real: z.array(z.file()).max(2) limpia los 3 archivos subidos (0 huérfanos) y respeta maxTotalBytes', async () => {
		const owner = `zod-${RUN_ID}`;
		const [a, b, c] = await Promise.all([
			uploadRealFile(client, makeRealPngBytes(11, 400), 'image/png'),
			uploadRealFile(client, makeRealPngBytes(12, 400), 'image/png'),
			uploadRealFile(client, makeRealPngBytes(13, 400), 'image/png')
		]);
		await Promise.all([
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: a, ownerId: owner }),
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: b, ownerId: owner }),
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: c, ownerId: owner })
		]);

		const maxRes = await client.mutation(api.test_productos.crearZod, {
			nombre: `[${RUN_ID}] Zod Max`,
			precio: 10,
			imagenesIds: [a, b, c],
			ownerId: owner
		});
		expect(isSvexValidationError(maxRes)).toBe(true);
		if (isSvexValidationError(maxRes)) {
			expect(maxRes.issues[0]?.message).toBe('Máximo 2 imágenes');
		}
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: a })).toBe(false);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: b })).toBe(false);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: c })).toBe(false);

		// maxTotalBytes excedido (2 x 416 bytes > 500 bytes) -> ambos eliminados
		const [d, e] = await Promise.all([
			uploadRealFile(client, makeRealPngBytes(14, 400), 'image/png'),
			uploadRealFile(client, makeRealPngBytes(15, 400), 'image/png')
		]);
		await Promise.all([
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: d, ownerId: owner }),
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: e, ownerId: owner })
		]);
		const budgetRes = await client.mutation(api.test_productos.crearZod, {
			nombre: `[${RUN_ID}] Zod Budget`,
			precio: 10,
			imagenesIds: [d, e],
			ownerId: owner,
			maxTotalBytes: 500
		});
		expect(isSvexValidationError(budgetRes)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: d })).toBe(false);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: e })).toBe(false);
	});

	it('Seguridad adversarial en Convex real: MIME spoofing, 0-bytes, JS falso, SHA-256 alterado, IDOR y protección de archivos externos no registrados', async () => {
		// 1. SVG con comentario HTML camuflado como image/png
		const spoofSvg = new TextEncoder().encode(
			'<!-- safe --><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
		);
		const stSvg = await uploadRealFile(client, spoofSvg, 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: stSvg });
		const resSvg = await client.mutation(api.test_productos.crear, {
			nombre: `[${RUN_ID}] Spoof SVG`,
			precio: 10,
			imagenesIds: [stSvg]
		});
		expect(isSvexValidationError(resSvg)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stSvg })).toBe(
			false
		);

		// 2. Archivo de 0 bytes declarando image/png
		const stEmpty = await uploadRealFile(client, new Uint8Array([]), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: stEmpty });
		const resEmpty = await client.mutation(api.test_productos.crear, {
			nombre: `[${RUN_ID}] Empty PNG`,
			precio: 10,
			imagenesIds: [stEmpty]
		});
		expect(isSvexValidationError(resEmpty)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stEmpty })).toBe(
			false
		);

		// 3. JS plano declarando image/jpeg
		const stJs = await uploadRealFile(
			client,
			new TextEncoder().encode('console.log("xss")'),
			'image/jpeg'
		);
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: stJs });
		const resJs = await client.mutation(api.test_productos.crear, {
			nombre: `[${RUN_ID}] Fake JPG`,
			precio: 10,
			imagenesIds: [stJs]
		});
		expect(isSvexValidationError(resJs)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stJs })).toBe(
			false
		);

		// 4. SHA-256 alterado -> rechazado y borrado de _storage
		const stTamper = await uploadRealFile(client, makeRealPngBytes(20), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: stTamper });
		const resTamper = await client.mutation(api.test_productos.crear, {
			nombre: `[${RUN_ID}] Tamper`,
			precio: 10,
			imagenesIds: [stTamper],
			expectedSha256: { [stTamper]: 'f'.repeat(64) }
		});
		expect(isSvexValidationError(resTamper)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stTamper })).toBe(
			false
		);

		// 5. Ataque IDOR cruzado: Alice sube y registra su archivo; Bob intenta borrarlo o robarlo
		const alice = `alice-idor-${RUN_ID}`;
		const bob = `bob-idor-${RUN_ID}`;
		const stAlice = await uploadRealFile(client, makeRealPngBytes(30), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: stAlice,
			ownerId: alice
		});

		// Bob intenta secuestrar el registro -> ConvexError
		await expect(
			client.mutation(api.svex_upload_guard.registrarSubida, { storageId: stAlice, ownerId: bob })
		).rejects.toThrow(ConvexError);

		// Bob fuerza un fallo de validación esperando que svexValid borre el archivo de Alice
		const bobDeleteAttempt = await client.mutation(api.test_productos.crear, {
			nombre: 'x',
			precio: 0,
			imagenesIds: [stAlice],
			ownerId: bob
		});
		expect(isSvexValidationError(bobDeleteAttempt)).toBe(true);
		// El archivo de Alice SIGUE INTACTO en _storage
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stAlice })).toBe(
			true
		);

		// 6. Garantía crítica: un archivo subido directo a Convex SIN pasar por svex_upload_guard
		// JAMÁS es borrado por fallo de validación ni por purgarHuerfanosPrueba
		const stExternal = await uploadRealFile(client, makeRealPngBytes(31), 'image/png');
		const failOnExternal = await client.mutation(api.test_productos.crear, {
			nombre: 'x',
			precio: 0,
			imagenesIds: [stExternal]
		});
		expect(isSvexValidationError(failOnExternal)).toBe(true);
		expect(
			await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stExternal })
		).toBe(true);

		// Purgar pendientes limpia stAlice, pero JAMÁS toca stExternal
		const purge = await client.mutation(api.svex_upload_guard.purgarHuerfanosPrueba, {
			olderThanMs: 0
		});
		expect(purge.storageIds).toContain(stAlice);
		expect(purge.storageIds).not.toContain(stExternal);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stAlice })).toBe(
			false
		);
		expect(
			await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stExternal })
		).toBe(true);

		// 7. Opt-out { guard: false } (disableGuard: true) permite crear y luego limpiar el archivo de prueba
		const optOutProd = await client.mutation(api.test_productos.crear, {
			nombre: `[${RUN_ID}] OptOut Guard`,
			precio: 19,
			imagenesIds: [stExternal],
			disableGuard: true
		});
		expect(isSvexMessage(optOutProd)).toBe(true);
		if (isSvexMessage(optOutProd) && optOutProd.data?.id) {
			await client.mutation(api.test_productos.eliminar, { id: optOutProd.data.id });
			expect(
				await client.query(api.svex_upload_guard.existeEnStorage, { storageId: stExternal })
			).toBe(false);
		}
	});

	it('perfiles (nested direccion, 1 archivo avatarId, slugDisponible, edición y limpieza) + HTTP Action segura', async () => {
		const owner = `perfil-${RUN_ID}`;
		const slug = `user-${RUN_ID}`;
		const avatar1 = await uploadRealFile(client, makeRealPngBytes(41), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: avatar1,
			ownerId: owner
		});

		expect(await client.query(api.test_perfiles.slugDisponible, { slug })).toBe(true);

		const created = await client.mutation(api.test_perfiles.crear, {
			slug,
			nombre: 'Ana\u202E García',
			edad: 28,
			rol: 'editor',
			activo: true,
			tags: ['svelte', 'convex'],
			direccion: { calle: 'Av. Principal 123', ciudad: 'Madrid' },
			bio: 'Tester\u0000',
			avatarId: avatar1,
			ownerId: owner
		});
		expect(isSvexMessage(created)).toBe(true);
		if (!isSvexMessage(created) || !created.data?.id) {
			throw new Error('Perfil no creado');
		}
		const perfilId = created.data.id;
		createdPerfilIds.push(perfilId);

		expect(await client.query(api.test_perfiles.slugDisponible, { slug })).toBe(false);

		// Verificar HTTP Action segura contra PUBLIC_CONVEX_SITE_URL (si está disponible)
		if (CONVEX_SITE_URL) {
			const pngResp = await fetch(
				`${CONVEX_SITE_URL}/svex-file?storageId=${encodeURIComponent(avatar1)}&name=avatar.png&inline=1`
			);
			expect(pngResp.status).toBe(200);
			expect(pngResp.headers.get('x-content-type-options')).toBe('nosniff');
			expect(pngResp.headers.get('content-security-policy')).toContain('sandbox');
			expect(pngResp.headers.get('content-disposition')).toBe(
				`inline; filename="avatar.png"; filename*=UTF-8''avatar.png`
			);

			// Subir un SVG temporal para probar que HTTP Action SIEMPRE lo fuerza a attachment + octet-stream
			const svgId = await uploadRealFile(
				client,
				new TextEncoder().encode(
					'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
				),
				'image/svg+xml'
			);
			await client.mutation(api.svex_upload_guard.registrarSubida, {
				storageId: svgId,
				ownerId: owner
			});
			const svgResp = await fetch(
				`${CONVEX_SITE_URL}/svex-file?storageId=${encodeURIComponent(svgId)}&name=../../evil.svg&inline=1`
			);
			expect(svgResp.status).toBe(200);
			expect(svgResp.headers.get('content-type')).toBe('application/octet-stream');
			expect(svgResp.headers.get('content-disposition')).toBe(
				`attachment; filename="evil.svg"; filename*=UTF-8''evil.svg`
			);
			expect(svgResp.headers.get('x-content-type-options')).toBe('nosniff');
			await client.mutation(api.svex_upload_guard.purgarHuerfanosPrueba, { olderThanMs: 0 });
		}

		// Reemplazar avatar -> avatar1 se borra de _storage
		const avatar2 = await uploadRealFile(client, makeRealPngBytes(42), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, {
			storageId: avatar2,
			ownerId: owner
		});

		const edited = await client.mutation(api.test_perfiles.editar, {
			id: perfilId,
			slug,
			nombre: 'Ana García Actualizada',
			edad: 29,
			rol: 'admin',
			activo: true,
			tags: ['svelte'],
			direccion: { calle: 'Calle Nueva 45', ciudad: 'Madrid' },
			avatarId: avatar2,
			ownerId: owner
		});
		expect(isSvexMessage(edited)).toBe(true);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: avatar1 })).toBe(
			false
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: avatar2 })).toBe(
			true
		);

		// Eliminar perfil -> avatar2 se borra y el slug vuelve a estar disponible
		await client.mutation(api.test_perfiles.eliminar, { id: perfilId });
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: avatar2 })).toBe(
			false
		);
		expect(await client.query(api.test_perfiles.slugDisponible, { slug })).toBe(true);
	});

	it('solo archivos (Valibot 1 archivo + Zod v4 lote múltiple) y res.commit() al quitar todas las imágenes', async () => {
		// 1. Solo 1 archivo (Valibot)
		const soloId = await uploadRealFile(client, makeRealPngBytes(99), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: soloId });
		const soloRes = await client.mutation(api.test_medios.subirSoloArchivo, { archivoId: soloId });
		expect(isSvexMessage(soloRes)).toBe(true);
		if (isSvexMessage(soloRes) && soloRes.data?.id) {
			expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: soloId })).toBe(
				true
			);
			await client.mutation(api.test_medios.eliminar, { id: soloRes.data.id });
			expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: soloId })).toBe(
				false
			);
		}

		// 2. Solo archivos múltiples (Zod v4): 2 válidos -> guardados; 4 (>max 3) -> todos borrados
		const z1 = await uploadRealFile(client, makeRealPngBytes(11), 'image/png');
		const z2 = await uploadRealFile(client, makeRealPngBytes(12), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: z1 });
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: z2 });
		const loteOk = await client.mutation(api.test_medios.subirLoteSoloArchivosZod, {
			archivosIds: [z1, z2]
		});
		expect(isSvexMessage(loteOk)).toBe(true);
		if (isSvexMessage(loteOk) && loteOk.data?.ids) {
			for (const mid of loteOk.data.ids) {
				await client.mutation(api.test_medios.eliminar, { id: mid });
			}
		}
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: z1 })).toBe(
			false
		);
		expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: z2 })).toBe(
			false
		);

		// 3. Quitar TODAS las imágenes en editar -> res.commit() limpia _storage
		const imgId = await uploadRealFile(client, makeRealPngBytes(77), 'image/png');
		await client.mutation(api.svex_upload_guard.registrarSubida, { storageId: imgId });
		const prodName = `Live ClearAll ${Date.now()}`;
		const created = await client.mutation(api.test_productos.crear, {
			nombre: prodName,
			precio: 50,
			imagenesIds: [imgId]
		});
		expect(isSvexMessage(created)).toBe(true);
		if (isSvexMessage(created) && created.data?.id) {
			createdProductIds.push(created.data.id);
			const cleared = await client.mutation(api.test_productos.editar, {
				id: created.data.id,
				nombre: prodName,
				precio: 55,
				imagenesIds: []
			});
			expect(isSvexMessage(cleared)).toBe(true);
			expect(await client.query(api.svex_upload_guard.existeEnStorage, { storageId: imgId })).toBe(
				false
			);
		}
	});
});
