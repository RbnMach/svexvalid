import { defineTable } from 'convex/server';
import { ConvexError, v, type GenericId } from 'convex/values';
import {
	detectMimeFromBytes,
	isDangerousWebMime,
	isSafeInlineImageMime,
	normalizeMimeType,
	resolveSniffedMime,
	SNIFF_HEADER_BYTES
} from '../shared/mime.js';
import type { SvexFileMetadata } from '../shared/protocol.js';
import {
	svexSanitizeFilename,
	svexSanitizeText,
	timingSafeEqualSha256
} from '../shared/sanitize.js';
import { normalizeStorageIdSet } from './files.js';
import type { SvexMutationCtx, SvexStorageIdInput } from './types.js';

export const DEFAULT_UPLOADS_TABLE = 'svex_upload_guard';
export const DEFAULT_MAX_UNREGISTERED_AGE_MS = 15 * 60 * 1000;
const REGISTER_SNIFF_BYTES = SNIFF_HEADER_BYTES;
const DEFAULT_REGISTER_MAX_SNIFF_BYTES = 8 * 1024 * 1024;

/**
 * Definición de columnas de la tabla `svex_upload_guard` (lista para `svexTables` o `defineTable(...)`).
 * Almacena metadatos verificados exclusivamente en servidor (`size`, `sha256`, `declaredMime`, `detectedMime`)
 * para evitar lecturas repetidas de `_storage`, bloquear IDOR y garantizar que NUNCA se borren
 * archivos subidos a Convex fuera del flujo de `svexvalid`.
 */
export const svexUploadGuardTableFields = {
	storageId: v.id('_storage'),
	ownerId: v.optional(v.string()),
	status: v.union(v.literal('pending'), v.literal('claimed')),
	createdAt: v.number(),
	claimedAt: v.optional(v.number()),
	purpose: v.optional(v.string()),
	size: v.optional(v.number()),
	sha256: v.optional(v.string()),
	declaredMime: v.optional(v.string()),
	detectedMime: v.optional(v.string()),
	filename: v.optional(v.string())
};

/**
 * Construye la definición completa de la tabla `svex_upload_guard` con sus 3 índices listos para Convex.
 */
export function svexUploadGuardTable() {
	return defineTable(svexUploadGuardTableFields)
		.index('by_storageId', ['storageId'])
		.index('by_status_createdAt', ['status', 'createdAt'])
		.index('by_owner_createdAt', ['ownerId', 'createdAt']);
}

/**
 * Bloque listo para insertar en 1 línea dentro de `convex/schema.ts`:
 * ```ts
 * export default defineSchema({
 *   ...svexTables,
 *   productos: defineTable({ ... })
 * });
 * ```
 */
export const svexTables = {
	[DEFAULT_UPLOADS_TABLE]: svexUploadGuardTable()
};

/**
 * Validadores de `args` listos para tu mutation `registrarSubida`:
 * ```ts
 * export const registrarSubida = mutation({
 *   args: svexRegisterUploadArgs,
 *   returns: v.null(),
 *   handler: async (ctx, args) => {
 *     await svexRegisterUpload(ctx, args);
 *     return null;
 *   }
 * });
 * ```
 */
export const svexRegisterUploadArgs = {
	storageId: v.id('_storage'),
	purpose: v.optional(v.string()),
	filename: v.optional(v.string())
};

export type SvexUploadRecord = {
	_id: string;
	storageId: GenericId<'_storage'>;
	ownerId?: string;
	status: 'pending' | 'claimed';
	createdAt: number;
	claimedAt?: number;
	purpose?: string;
	size?: number;
	sha256?: string;
	declaredMime?: string;
	detectedMime?: string;
	filename?: string;
};

type IndexRangeBuilderLike = {
	eq(field: string, value: unknown): IndexRangeBuilderLike;
	lt(field: string, value: unknown): IndexRangeBuilderLike;
};

type QueryLike = {
	withIndex(
		indexName: string,
		range: (q: IndexRangeBuilderLike) => IndexRangeBuilderLike
	): {
		first(): Promise<SvexUploadRecord | null>;
		take(n: number): Promise<SvexUploadRecord[]>;
	};
};

/**
 * Contexto mínimo compatible con cualquier `MutationCtx` de Convex que tenga la tabla `svex_upload_guard`
 * (o tabla personalizada con los mismos campos e índices).
 */
export interface SvexUploadGuardMutationCtx extends SvexMutationCtx {
	db: SvexMutationCtx['db'] & {
		query(table: never): unknown;
		insert(table: never, value: never): Promise<unknown>;
		patch(table: never, id: never, value: never): Promise<void>;
		delete(table: never, id: never): Promise<void>;
	};
}

function queryTable(ctx: SvexUploadGuardMutationCtx, tableName: string): QueryLike {
	return (ctx.db.query as unknown as (t: string) => QueryLike)(tableName);
}

function insertRow(
	ctx: SvexUploadGuardMutationCtx,
	tableName: string,
	value: Record<string, unknown>
): Promise<unknown> {
	return (ctx.db.insert as unknown as (t: string, v: Record<string, unknown>) => Promise<unknown>)(
		tableName,
		value
	);
}

function patchRow(
	ctx: SvexUploadGuardMutationCtx,
	tableName: string,
	id: string,
	value: Record<string, unknown>
): Promise<void> {
	return (
		ctx.db.patch as unknown as (
			t: string,
			rowId: string,
			v: Record<string, unknown>
		) => Promise<void>
	)(tableName, id, value);
}

function deleteRow(ctx: SvexUploadGuardMutationCtx, tableName: string, id: string): Promise<void> {
	return (ctx.db.delete as unknown as (t: string, rowId: string) => Promise<void>)(tableName, id);
}

function isMissingTableOrIndexError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return (
		/table\s+["'`]?[a-z0-9_]+["'`]?\s+(does not exist|not found|is not defined)/i.test(msg) ||
		/index\s+["'`]?[a-z0-9_.]+["'`]?\s+(does not exist|not found)/i.test(msg) ||
		/unknown table/i.test(msg)
	);
}

async function findUploadRecord(
	ctx: SvexUploadGuardMutationCtx,
	tableName: string,
	storageId: string
): Promise<SvexUploadRecord | null> {
	try {
		return await queryTable(ctx, tableName)
			.withIndex('by_storageId', (q) => q.eq('storageId', storageId))
			.first();
	} catch (err) {
		if (isMissingTableOrIndexError(err)) {
			throw new ConvexError(
				`[svexvalid] Falta la tabla "${tableName}" (índice "by_storageId") en convex/schema.ts. Agrégala en 1 línea con "...svexTables" (recomendado para seguridad anti-IDOR y limpieza segura) o desactiva el guard explícitamente con { guard: false }.`
			);
		}
		throw err;
	}
}

export type SvexRegisterUploadParams = {
	storageId: GenericId<'_storage'>;
	/** Propietario opcional; si se omite, se lee automáticamente de `ctx.auth?.getUserIdentity()?.subject`. */
	ownerId?: string;
	purpose?: string;
	/** Nombre original opcional enviado por el cliente (se sanea automáticamente en servidor). */
	filename?: string;
	/** Si `true` (default), inspecciona magic bytes en servidor y guarda `detectedMime` en `svex_upload_guard`. */
	sniffMime?: boolean;
	/** Límite máximo en bytes para leer magic bytes al registrar (default: 8 MB). */
	maxSniffBytes?: number;
	/**
	 * Antigüedad máxima permitida en ms respecto a `_storage._creationTime` para registrar un upload nuevo
	 * (default: 15 min). Impide secuestrar o programar borrado de archivos externos históricos ya presentes en `_storage`.
	 */
	maxAgeMs?: number;
	tableName?: string;
};

export type SvexRegisterUploadResult = {
	storageId: GenericId<'_storage'>;
	size: number;
	sha256?: string;
	declaredMime?: string;
	detectedMime?: string;
	filename?: string;
};

async function sniffServerMime(
	ctx: SvexUploadGuardMutationCtx,
	storageId: GenericId<'_storage'>,
	size: number,
	declaredMime: string,
	maxSniffBytes: number
): Promise<string | undefined> {
	if (size === 0) {
		return 'application/x-empty';
	}
	// Si no se puede leer magic bytes reales (excede maxSniffBytes o sin ctx.storage.get),
	// JAMÁS guardar `declaredMime` sin verificar como si fuera `detectedMime`.
	if (size > maxSniffBytes || typeof ctx.storage.get !== 'function') {
		return undefined;
	}
	try {
		const blob = await ctx.storage.get(storageId);
		if (!blob) return resolveSniffedMime(declaredMime, null);
		const head = await blob.slice(0, REGISTER_SNIFF_BYTES).arrayBuffer();
		const detected = detectMimeFromBytes(new Uint8Array(head));
		return resolveSniffedMime(declaredMime, detected);
	} catch {
		return resolveSniffedMime(declaredMime, null);
	}
}

/**
 * Registra un `storageId` recién subido como `pending` en `svex_upload_guard` con metadatos verificados
 * exclusivamente en servidor (`size`, `sha256`, `declaredMime`, `detectedMime` por magic bytes).
 * - Resuelve `ownerId` automáticamente desde `ctx.auth?.getUserIdentity()?.subject` si no se indica.
 * - Verifica que el archivo realmente exista en `_storage`.
 * - Rechaza re-registrar un `storageId` ya existente de otro usuario o ya `claimed` (impide secuestro de propiedad).
 */
export async function svexRegisterUpload(
	ctx: SvexUploadGuardMutationCtx,
	params: SvexRegisterUploadParams
): Promise<SvexRegisterUploadResult> {
	const tableName = params.tableName ?? DEFAULT_UPLOADS_TABLE;
	let meta: Awaited<ReturnType<SvexMutationCtx['db']['system']['get']>>;
	try {
		meta = await ctx.db.system.get('_storage', params.storageId);
	} catch {
		meta = null;
	}
	if (!meta) {
		throw new ConvexError('El archivo no existe en almacenamiento');
	}

	let ownerId = params.ownerId;
	if (ownerId === undefined && typeof ctx.auth?.getUserIdentity === 'function') {
		const identity = await ctx.auth.getUserIdentity();
		if (identity?.subject) {
			ownerId = identity.subject;
		}
	}

	const existing = await findUploadRecord(ctx, tableName, params.storageId);
	if (existing) {
		if (existing.ownerId === ownerId && existing.status === 'pending') {
			return {
				storageId: params.storageId,
				size: existing.size ?? meta.size,
				sha256: existing.sha256 ?? meta.sha256,
				declaredMime: existing.declaredMime ?? normalizeMimeType(meta.contentType),
				detectedMime: existing.detectedMime,
				filename: existing.filename
			};
		}
		throw new ConvexError('Este archivo ya pertenece a otro registro o usuario');
	}

	// Protección crítica anti-secuestro retroactivo: rechaza registrar archivos históricos ya existentes en `_storage`
	const rawMaxAge = params.maxAgeMs ?? DEFAULT_MAX_UNREGISTERED_AGE_MS;
	const maxAgeMs =
		Number.isFinite(rawMaxAge) && rawMaxAge >= 0 ? rawMaxAge : DEFAULT_MAX_UNREGISTERED_AGE_MS;
	if (meta._creationTime !== undefined && Date.now() - meta._creationTime > maxAgeMs) {
		throw new ConvexError('El archivo expiró antes de ser registrado');
	}

	const maxRegisterSniffBytes =
		params.maxSniffBytes !== undefined &&
		Number.isFinite(params.maxSniffBytes) &&
		params.maxSniffBytes > 0
			? Math.floor(params.maxSniffBytes)
			: DEFAULT_REGISTER_MAX_SNIFF_BYTES;
	const declaredMime = normalizeMimeType(meta.contentType);
	const shouldSniff = params.sniffMime !== false;
	const detectedMime = shouldSniff
		? await sniffServerMime(ctx, params.storageId, meta.size, declaredMime, maxRegisterSniffBytes)
		: undefined;
	const safeFilename =
		params.filename !== undefined && params.filename.trim().length > 0
			? svexSanitizeFilename(params.filename)
			: undefined;
	const safePurpose =
		params.purpose !== undefined
			? svexSanitizeText(params.purpose, {
					preserveNewlines: false,
					trim: true
				}).slice(0, 128) || undefined
			: undefined;

	await insertRow(ctx, tableName, {
		storageId: params.storageId,
		...(ownerId !== undefined ? { ownerId } : {}),
		status: 'pending',
		createdAt: Date.now(),
		...(safePurpose !== undefined ? { purpose: safePurpose } : {}),
		size: meta.size,
		...(meta.sha256 !== undefined ? { sha256: meta.sha256 } : {}),
		...(declaredMime ? { declaredMime } : {}),
		...(detectedMime ? { detectedMime } : {}),
		...(safeFilename ? { filename: safeFilename } : {})
	});

	return {
		storageId: params.storageId,
		size: meta.size,
		sha256: meta.sha256,
		declaredMime: declaredMime || undefined,
		detectedMime,
		filename: safeFilename
	};
}

export type SvexUploadGuardOptions = {
	/** Identificador del propietario actual (ej. `identity.subject`). */
	ownerId?: string;
	/** Propósito esperado opcional (ej. `'avatar'`, `'producto'`). Si se indica, exige coincidencia exacta en `svex_upload_guard`. */
	purpose?: string;
	/** IDs ya asociados al documento en operaciones de edición. */
	keepExisting?: SvexStorageIdInput;
	/** Nombre de la tabla de tracking (default: `'svex_upload_guard'`). */
	tableName?: string;
	/** Si `true`, exige que todo archivo nuevo haya sido registrado previamente con `svexRegisterUpload`. */
	requireRegistered?: boolean;
	/**
	 * Permite borrar archivos NO registrados en `svex_upload_guard` si falla la validación (default: `false`).
	 * Mantenerlo en `false` garantiza que `svexvalid` JAMÁS borre archivos subidos directamente a Convex fuera de `svexvalid`.
	 */
	allowDeleteUnregistered?: boolean;
	/** Ventana máxima de antigüedad (ms) para aceptar archivos no registrados (default: 15 min). */
	maxUnregisteredAgeMs?: number;
};

export type SvexUploadGuard = {
	verifyFileOwnership: (id: string, meta: SvexFileMetadata) => Promise<boolean>;
	canDeleteFile: (id: string, meta: SvexFileMetadata) => Promise<boolean>;
	/** Verifica que el usuario actual tenga permiso para borrar un archivo previo de `keepExisting` al editar/vaciar. */
	canDeleteExisting: (id: string) => Promise<boolean>;
	/** Devuelve `detectedMime` verificado en servidor si el archivo fue registrado en `svex_upload_guard` y coincide con `_storage`. */
	getCachedDetectedMime: (id: string, meta: SvexFileMetadata) => Promise<string | undefined>;
	markClaimed: (
		storageIds: SvexStorageIdInput,
		resolvedMeta?: ReadonlyMap<string, SvexFileMetadata>
	) => Promise<void>;
	markDeleted: (storageIds: SvexStorageIdInput) => Promise<void>;
};

function recordMatchesStorageMeta(record: SvexUploadRecord, meta: SvexFileMetadata): boolean {
	if (record.size !== undefined && record.size !== meta.size) {
		return false;
	}
	if (
		record.sha256 !== undefined &&
		meta.sha256 !== undefined &&
		!timingSafeEqualSha256(record.sha256, meta.sha256)
	) {
		return false;
	}
	return true;
}

/**
 * Crea un guardia de propiedad, metadatos verificados y ciclo de vida conectado a `svex_upload_guard`:
 * - Impide adjuntar o borrar archivos que pertenezcan a otro usuario o a otro documento (`claimed`).
 * - Por defecto **NUNCA autoriza borrar archivos no registrados en `svex_upload_guard`**, protegiendo
 *   cualquier archivo subido directamente a Convex fuera de `svexvalid`.
 * - Reutiliza `detectedMime` ya verificado en servidor (evitando releer el blob de `_storage`).
 */
export function svexCreateUploadGuard(
	ctx: SvexUploadGuardMutationCtx,
	options: SvexUploadGuardOptions = {}
): SvexUploadGuard {
	const tableName = options.tableName ?? DEFAULT_UPLOADS_TABLE;
	const keepSet = normalizeStorageIdSet(options.keepExisting);
	const rawMaxAge = options.maxUnregisteredAgeMs ?? DEFAULT_MAX_UNREGISTERED_AGE_MS;
	const maxAge =
		Number.isFinite(rawMaxAge) && rawMaxAge >= 0 ? rawMaxAge : DEFAULT_MAX_UNREGISTERED_AGE_MS;
	const recordCache = new Map<string, SvexUploadRecord | null>();

	const lookupRecord = async (id: string): Promise<SvexUploadRecord | null> => {
		if (recordCache.has(id)) {
			return recordCache.get(id) ?? null;
		}
		const rec = await findUploadRecord(ctx, tableName, id);
		recordCache.set(id, rec);
		return rec;
	};

	return {
		async verifyFileOwnership(id: string, meta: SvexFileMetadata): Promise<boolean> {
			const record = await lookupRecord(id);

			if (keepSet.has(id)) {
				if (record && record.ownerId !== undefined && record.ownerId !== options.ownerId) {
					return false;
				}
				if (record && options.purpose !== undefined && record.purpose !== options.purpose) {
					return false;
				}
				if (record && !recordMatchesStorageMeta(record, meta)) {
					return false;
				}
				return true;
			}

			if (record) {
				// No se permite reutilizar un archivo ya reclamado por otro documento
				if (record.status === 'claimed') {
					return false;
				}
				if (record.ownerId !== undefined && record.ownerId !== options.ownerId) {
					return false;
				}
				if (options.purpose !== undefined && record.purpose !== options.purpose) {
					return false;
				}
				if (!recordMatchesStorageMeta(record, meta)) {
					return false;
				}
				return true;
			}

			// Si se exige registro o un `purpose` específico, un archivo NO registrado nunca puede cumplirlo
			if (options.requireRegistered || options.purpose !== undefined) {
				return false;
			}

			if (meta.creationTime !== undefined && Date.now() - meta.creationTime > maxAge) {
				return false;
			}

			return true;
		},

		async canDeleteExisting(id: string): Promise<boolean> {
			const record = await lookupRecord(id);
			if (!record) {
				// En modo estricto (`requireRegistered` o `purpose`), nunca borrar archivos externos sin registro
				return !options.requireRegistered && options.purpose === undefined;
			}
			if (record.ownerId !== undefined && record.ownerId !== options.ownerId) {
				return false;
			}
			if (options.purpose !== undefined && record.purpose !== options.purpose) {
				return false;
			}
			return true;
		},

		async getCachedDetectedMime(id: string, meta: SvexFileMetadata): Promise<string | undefined> {
			const record = await lookupRecord(id);
			if (!record || !record.detectedMime) {
				return undefined;
			}
			if (!recordMatchesStorageMeta(record, meta)) {
				return undefined;
			}
			return record.detectedMime;
		},

		async canDeleteFile(id: string, meta: SvexFileMetadata): Promise<boolean> {
			if (keepSet.has(id)) {
				return false;
			}

			const record = await lookupRecord(id);
			if (record) {
				if (record.status !== 'pending') {
					return false;
				}
				if (record.ownerId !== undefined && record.ownerId !== options.ownerId) {
					return false;
				}
				if (options.purpose !== undefined && record.purpose !== options.purpose) {
					return false;
				}
				if (!recordMatchesStorageMeta(record, meta)) {
					return false;
				}
				// Puro (sin efectos secundarios): la fila de tracking se elimina en `markDeleted` tras borrar `_storage`
				return true;
			}

			// Protección crítica: JAMÁS eliminar archivos de Convex que no fueron registrados por svexvalid,
			// salvo que el desarrollador habilite explícitamente `allowDeleteUnregistered: true`.
			if (
				!options.allowDeleteUnregistered ||
				options.requireRegistered ||
				options.purpose !== undefined
			) {
				return false;
			}

			if (meta.creationTime !== undefined && Date.now() - meta.creationTime > maxAge) {
				return false;
			}

			return true;
		},

		async markClaimed(
			storageIds: SvexStorageIdInput,
			resolvedMeta?: ReadonlyMap<string, SvexFileMetadata>
		): Promise<void> {
			const ids = normalizeStorageIdSet(storageIds);
			const now = Date.now();
			for (const id of ids) {
				const existing = await lookupRecord(id);
				const meta = resolvedMeta?.get(id);
				if (existing) {
					if (existing.status !== 'claimed') {
						await patchRow(ctx, tableName, existing._id, {
							status: 'claimed',
							claimedAt: now,
							...(options.ownerId !== undefined && existing.ownerId === undefined
								? { ownerId: options.ownerId }
								: {}),
							...(options.purpose !== undefined && existing.purpose === undefined
								? { purpose: options.purpose }
								: {}),
							...(existing.size === undefined && meta ? { size: meta.size } : {}),
							...(existing.sha256 === undefined && meta?.sha256 ? { sha256: meta.sha256 } : {})
						});
						recordCache.set(id, {
							...existing,
							status: 'claimed',
							claimedAt: now,
							...(options.purpose !== undefined && existing.purpose === undefined
								? { purpose: options.purpose }
								: {})
						});
					}
				} else {
					const declaredMime = meta?.contentType ? normalizeMimeType(meta.contentType) : undefined;
					await insertRow(ctx, tableName, {
						storageId: id,
						...(options.ownerId !== undefined ? { ownerId: options.ownerId } : {}),
						status: 'claimed',
						createdAt: now,
						claimedAt: now,
						...(options.purpose !== undefined ? { purpose: options.purpose } : {}),
						...(meta ? { size: meta.size } : {}),
						...(meta?.sha256 ? { sha256: meta.sha256 } : {}),
						...(declaredMime ? { declaredMime } : {})
					});
					recordCache.delete(id);
				}
			}
		},

		async markDeleted(storageIds: SvexStorageIdInput): Promise<void> {
			const ids = normalizeStorageIdSet(storageIds);
			for (const id of ids) {
				const existing = await lookupRecord(id);
				if (existing) {
					await deleteRow(ctx, tableName, existing._id);
					recordCache.set(id, null);
				}
			}
		}
	};
}

export type SvexPurgeOrphansOptions = {
	/** Edad mínima en ms para considerar huérfano un upload `pending` (default: 30 min). */
	olderThanMs?: number;
	/** Máximo de registros a purgar por ejecución (default: `50`). */
	batchSize?: number;
	/** Nombre de la tabla de tracking (default: `'svex_upload_guard'`). */
	tableName?: string;
};

/**
 * Elimina de `_storage` y de `svex_upload_guard` ÚNICAMENTE los archivos registrados por `svexvalid`
 * que quedaron `pending` sin reclamarse tras el TTL (ideal para `internalMutation` invocada por `crons.ts`).
 *
 * Garantía: **NUNCA escanea `_storage` directamente**, por lo que jamás toca archivos subidos
 * a Convex por otros módulos, Actions, crons o backups ajenos a `svexvalid`.
 */
export async function svexPurgeOrphanUploads(
	ctx: SvexUploadGuardMutationCtx,
	options: SvexPurgeOrphansOptions = {}
): Promise<{ purgedCount: number; storageIds: string[] }> {
	const tableName = options.tableName ?? DEFAULT_UPLOADS_TABLE;
	const rawOlderThan = options.olderThanMs ?? 30 * 60 * 1000;
	const olderThanMs =
		Number.isFinite(rawOlderThan) && rawOlderThan >= 0 ? rawOlderThan : 30 * 60 * 1000;
	const rawBatch = options.batchSize ?? 50;
	const batchSize =
		Number.isFinite(rawBatch) && rawBatch >= 1
			? Math.max(1, Math.min(200, Math.floor(rawBatch)))
			: 50;
	const cutoff = Date.now() - olderThanMs;

	const staleRows = await queryTable(ctx, tableName)
		.withIndex('by_status_createdAt', (q) => q.eq('status', 'pending').lt('createdAt', cutoff))
		.take(batchSize);

	const purgedIds: string[] = [];

	for (const row of staleRows) {
		try {
			await ctx.storage.delete(row.storageId);
		} catch {
			// El objeto pudo haber sido eliminado previamente en _storage
		}
		await deleteRow(ctx, tableName, row._id);
		purgedIds.push(row.storageId);
	}

	return {
		purgedCount: purgedIds.length,
		storageIds: purgedIds
	};
}

export type SvexFileResponseHeadersOptions = {
	/** Permite render inline SOLO si el MIME es imagen segura (`image/jpeg|png|webp|avif|gif`). Default `false` (siempre `attachment`). */
	inline?: boolean;
	/** Cache-Control personalizado (default: `'private, max-age=3600, immutable'`). */
	cacheControl?: string;
};

/**
 * Genera cabeceras HTTP seguras para servir archivos de Convex Storage desde un `httpAction`:
 * - Siempre incluye `X-Content-Type-Options: nosniff` y `Content-Security-Policy: sandbox`.
 * - Bloquea render inline de tipos peligrosos (`image/svg+xml`, `text/html`, JS, XML) forzando descarga `attachment`.
 * - Sanea el nombre del archivo para `Content-Disposition` (ASCII + RFC 5987 UTF-8).
 */
function encodeRfc5987(value: string): string {
	return encodeURIComponent(value).replace(
		/['()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
	);
}

function sanitizeHeaderValue(value: string, fallback: string): string {
	let cleaned = '';
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		// RFC 9110: solo ASCII imprimible (evita CRLF injection y errores ByteString en Response/Headers)
		if (code >= 0x20 && code <= 0x7e) {
			cleaned += value[i];
		}
	}
	const trimmed = cleaned.trim();
	return trimmed.length > 0 ? trimmed : fallback;
}

export function svexFileResponseHeaders(
	contentType: string | null | undefined,
	filename = 'archivo',
	options: SvexFileResponseHeadersOptions = {}
): Record<string, string> {
	const mime = normalizeMimeType(contentType) || 'application/octet-stream';
	const safeName = svexSanitizeFilename(filename);
	const allowInline =
		options.inline === true && !isDangerousWebMime(mime) && isSafeInlineImageMime(mime);
	const dispositionType = allowInline ? 'inline' : 'attachment';
	const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_');
	const utf8Encoded = encodeRfc5987(safeName);
	const defaultCacheControl = 'private, max-age=3600, immutable';
	const safeCacheControl =
		options.cacheControl !== undefined
			? sanitizeHeaderValue(options.cacheControl, defaultCacheControl)
			: defaultCacheControl;

	return {
		'Content-Type': isDangerousWebMime(mime) ? 'application/octet-stream' : mime,
		'X-Content-Type-Options': 'nosniff',
		'Content-Security-Policy': "default-src 'none'; sandbox",
		'Cross-Origin-Resource-Policy': 'same-origin',
		'Content-Disposition': `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`,
		'Cache-Control': safeCacheControl
	};
}
