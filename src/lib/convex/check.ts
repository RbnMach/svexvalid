import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ConvexError, type GenericId } from 'convex/values';
import {
	detectMimeFromBytes,
	isSniffableBinaryMime,
	normalizeMimeType,
	resolveSniffedMime,
	SNIFF_HEADER_BYTES
} from '../shared/mime.js';
import {
	cloneContainerValue,
	getByPath,
	isForbiddenPathKey,
	MAX_PATH_DEPTH,
	MAX_TRAVERSAL_NODES,
	parseDotPath,
	setByPath,
	type PathKey
} from '../shared/path.js';
import {
	isPlainObject,
	isPlainRecord,
	isSvexValidationError,
	type SvexFileMetadata,
	type SvexIssue,
	type SvexValidationPayload
} from '../shared/protocol.js';
import {
	svexSanitizeDeep,
	timingSafeEqualSha256,
	type SvexSanitizeOptions
} from '../shared/sanitize.js';
import {
	DEFAULT_MAX_ISSUES,
	extractStandardIssues,
	isStandardSchema,
	type InferSvexOutput
} from '../shared/standard.js';
import { normalizeFailInput, svexFail, svexFailForm, svexFailIssues } from './fail.js';
import {
	countExplicitFileEntries,
	createVirtualFile,
	detectFileEntries,
	ensureGlobalFileShim,
	normalizeStorageIdSet,
	svexCleanupFiles
} from './files.js';
import { svexMsg } from './message.js';
import type {
	ReplaceFilesWithStorageIds,
	SvexFailInput,
	SvexValidFailFn,
	SvexValidHandler,
	SvexValidOptions,
	SvexValidResult,
	SvexMutationCtx,
	SvexSafeValidResult,
	SvexStorageIdInput
} from './types.js';
import {
	svexCreateUploadGuard,
	type SvexUploadGuard,
	type SvexUploadGuardOptions,
	type SvexUploadGuardMutationCtx
} from './uploads.js';
import { svexReturn } from './validators.js';

const DEFAULT_MAX_FILES = 100;
const SNIFF_BYTES_LENGTH = SNIFF_HEADER_BYTES;
const DEFAULT_MAX_SNIFF_BYTES = 8 * 1024 * 1024;
const MAX_EMPTY_FILE_PROBES = 50;

type EmptyValueCandidate = {
	segments: PathKey[];
	kind: 'array' | 'null';
};

function hasExplicitEmptyAtSegments(
	current: unknown,
	remainingSegments: ReadonlyArray<PathKey>
): boolean {
	if (remainingSegments.length === 0) {
		return current === null || (Array.isArray(current) && current.length === 0);
	}
	const [head, ...tail] = remainingSegments;
	if (head === '*') {
		if (!Array.isArray(current)) return false;
		return current.some((item) => hasExplicitEmptyAtSegments(item, tail));
	}
	const next = getByPath(current, [head]);
	return next !== undefined ? hasExplicitEmptyAtSegments(next, tail) : false;
}

function collectEmptyCandidates(
	value: unknown,
	segments: PathKey[],
	out: EmptyValueCandidate[],
	depth = 0,
	ancestors: WeakSet<object> = new WeakSet(),
	budget: { count: number } = { count: 0 }
): void {
	if (
		depth > MAX_PATH_DEPTH ||
		budget.count >= MAX_TRAVERSAL_NODES ||
		out.length >= MAX_EMPTY_FILE_PROBES
	) {
		return;
	}
	if (value === null) {
		if (segments.length > 0) {
			out.push({ segments, kind: 'null' });
		}
		return;
	}
	if (typeof value !== 'object') {
		return;
	}
	if (ancestors.has(value)) {
		return;
	}
	if (Array.isArray(value)) {
		if (value.length === 0) {
			if (segments.length > 0) {
				out.push({ segments, kind: 'array' });
			}
			return;
		}
		budget.count++;
		ancestors.add(value);
		try {
			for (let i = 0; i < value.length && budget.count < MAX_TRAVERSAL_NODES; i++) {
				collectEmptyCandidates(value[i], [...segments, i], out, depth + 1, ancestors, budget);
				if (out.length >= MAX_EMPTY_FILE_PROBES) break;
			}
		} finally {
			ancestors.delete(value);
		}
		return;
	}
	if (!isPlainObject(value)) {
		return;
	}
	budget.count++;
	ancestors.add(value);
	try {
		for (const [k, v] of Object.entries(value)) {
			if (budget.count >= MAX_TRAVERSAL_NODES || out.length >= MAX_EMPTY_FILE_PROBES) break;
			if (isForbiddenPathKey(k)) continue;
			collectEmptyCandidates(v, [...segments, k], out, depth + 1, ancestors, budget);
		}
	} finally {
		ancestors.delete(value);
	}
}

async function hasExplicitClearedFileField<Schema extends StandardSchemaV1>(
	schema: Schema,
	args: unknown,
	explicitFilePaths?: ReadonlyArray<string>
): Promise<boolean> {
	if (explicitFilePaths && explicitFilePaths.length > 0) {
		for (const rawPath of explicitFilePaths) {
			const segments = parseDotPath(rawPath);
			if (segments.length === 0) continue;
			if (hasExplicitEmptyAtSegments(args, segments)) {
				return true;
			}
		}
		return false;
	}

	if (!isPlainRecord(args)) {
		return false;
	}

	const candidates: EmptyValueCandidate[] = [];
	collectEmptyCandidates(args, [], candidates);
	if (candidates.length === 0) {
		return false;
	}

	for (const candidate of candidates) {
		const probeClone = cloneContainerValue(args);
		const probeVal = candidate.kind === 'array' ? ['__svex_probe__'] : '__svex_probe__';
		if (!setByPath(probeClone, candidate.segments, probeVal)) {
			continue;
		}
		const probeRes = await schema['~standard'].validate(probeClone);
		const detected = await detectFileEntries(schema, probeClone, probeRes.issues, undefined, 5);
		const targetKey = JSON.stringify(
			candidate.kind === 'array' ? [...candidate.segments, 0] : candidate.segments
		);
		if (detected.some((entry) => JSON.stringify(entry.segments) === targetKey)) {
			return true;
		}
	}

	return false;
}

function resolvePositiveInt(value: number | undefined, fallback: number): number {
	if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
		return Math.floor(value);
	}
	return fallback;
}

function isUploadsCtx(ctx: SvexMutationCtx): ctx is SvexUploadGuardMutationCtx {
	const db = ctx.db as Record<string, unknown>;
	return (
		typeof db.query === 'function' &&
		typeof db.insert === 'function' &&
		typeof db.patch === 'function' &&
		typeof db.delete === 'function'
	);
}

async function readConvexStorageMeta(
	ctx: SvexMutationCtx,
	storageId: string
): Promise<SvexFileMetadata | null> {
	let doc: Awaited<ReturnType<SvexMutationCtx['db']['system']['get']>>;
	try {
		doc = await ctx.db.system.get('_storage', storageId as GenericId<'_storage'>);
	} catch {
		return null;
	}
	if (!doc) {
		return null;
	}
	return {
		size: doc.size,
		contentType: doc.contentType,
		creationTime: doc._creationTime,
		sha256: doc.sha256
	};
}

async function resolveEffectiveMime(
	ctx: SvexMutationCtx,
	storageId: string,
	meta: SvexFileMetadata,
	sniffMime: boolean,
	isKeepExisting: boolean,
	maxSniffBytes: number,
	getCachedDetectedMime?: (id: string, meta: SvexFileMetadata) => Promise<string | undefined>
): Promise<string> {
	const declaredMime = normalizeMimeType(meta.contentType);
	if (!sniffMime) {
		return declaredMime;
	}
	// Evitar lecturas innecesarias a _storage para archivos vacíos (0 bytes)
	if (meta.size === 0) {
		return 'application/x-empty';
	}
	// Si `svexRegisterUpload` ya verificó los magic bytes en servidor y `size`/`sha256` coinciden con `_storage`,
	// reutilizar el resultado (0 lecturas a `ctx.storage.get()`), incluso en `keepExisting`.
	if (getCachedDetectedMime) {
		const cachedMime = await getCachedDetectedMime(storageId, meta);
		if (cachedMime) {
			return cachedMime;
		}
	}
	// Archivos ya consolidados en BD (`keepExisting`) no necesitan re-descargarse en cada edición
	if (isKeepExisting) {
		return declaredMime;
	}
	// Si el contexto de storage no implementa `.get()`, usar MIME declarado (entornos sin lectura de blob)
	if (typeof ctx.storage.get !== 'function') {
		return declaredMime;
	}
	// Protege el límite transaccional `fileReadBytes` de Convex para archivos > maxSniffBytes:
	// fail-closed para formatos binarios verificables (impide bypass subiendo SVG/HTML > 8 MB como image/png)
	if (meta.size > maxSniffBytes) {
		return isSniffableBinaryMime(declaredMime) ? 'application/octet-stream' : declaredMime;
	}

	try {
		const blob = await ctx.storage.get(storageId as GenericId<'_storage'>);
		if (!blob) {
			return resolveSniffedMime(declaredMime, null);
		}
		const headerBuffer = await blob.slice(0, SNIFF_BYTES_LENGTH).arrayBuffer();
		const detected = detectMimeFromBytes(new Uint8Array(headerBuffer));
		return resolveSniffedMime(declaredMime, detected);
	} catch {
		return resolveSniffedMime(declaredMime, null);
	}
}

async function resolveAutoGuard(
	ctx: SvexMutationCtx,
	options: SvexValidOptions | undefined
): Promise<SvexUploadGuard | null> {
	// `guard` está activo por defecto (`true`); solo se desactiva con `guard: false` explícito
	// o cuando el usuario suministra hooks manuales (ej. svexCreateUploadGuard(...) o adaptador S3) sin pedir `guard: true`.
	if (options?.guard === false) {
		return null;
	}
	if (
		options?.guard === undefined &&
		(options?.verifyFileOwnership !== undefined ||
			options?.canDeleteFile !== undefined ||
			options?.resolveFile !== undefined)
	) {
		return null;
	}
	if (!isUploadsCtx(ctx)) {
		return null;
	}
	const guardOpts: SvexUploadGuardOptions =
		typeof options?.guard === 'object' ? { ...options.guard } : {};

	if (guardOpts.ownerId === undefined && typeof ctx.auth?.getUserIdentity === 'function') {
		const identity = await ctx.auth.getUserIdentity();
		if (identity?.subject) {
			guardOpts.ownerId = identity.subject;
		}
	}
	if (guardOpts.keepExisting === undefined && options?.keepExisting !== undefined) {
		guardOpts.keepExisting = options.keepExisting;
	}

	return svexCreateUploadGuard(ctx, guardOpts);
}

async function cleanupRejectedUploads(
	ctx: SvexMutationCtx,
	storageIds: ReadonlySet<string>,
	resolvedMeta: ReadonlyMap<string, SvexFileMetadata>,
	keepExisting: ReadonlySet<string>,
	unauthorizedIds: ReadonlySet<string>,
	options: SvexValidOptions | undefined,
	canDeleteFn: ((id: string, meta: SvexFileMetadata) => boolean | Promise<boolean>) | undefined,
	markDeletedFn?: (ids: SvexStorageIdInput) => Promise<void>
): Promise<void> {
	if (options?.cleanupOnFail === false || storageIds.size === 0) {
		return;
	}

	const deleteFn =
		options?.deleteFile ?? ((id: string) => ctx.storage.delete(id as GenericId<'_storage'>));
	const now = Date.now();
	const candidateIds: GenericId<'_storage'>[] = [];
	const deletions: Promise<void>[] = [];

	for (const id of storageIds) {
		if (keepExisting.has(id) || unauthorizedIds.has(id)) {
			continue;
		}
		const meta = resolvedMeta.get(id);
		if (!meta) {
			continue;
		}
		if (
			options?.maxDeleteAgeMs !== undefined &&
			Number.isFinite(options.maxDeleteAgeMs) &&
			options.maxDeleteAgeMs >= 0 &&
			meta.creationTime !== undefined &&
			now - meta.creationTime > options.maxDeleteAgeMs
		) {
			continue;
		}
		if (canDeleteFn) {
			const allowed = await canDeleteFn(id, meta);
			if (!allowed) {
				continue;
			}
		}
		candidateIds.push(id as GenericId<'_storage'>);
		deletions.push(deleteFn(id));
	}

	if (deletions.length > 0) {
		const settled = await Promise.allSettled(deletions);
		if (markDeletedFn) {
			const actuallyDeleted: GenericId<'_storage'>[] = [];
			for (let i = 0; i < settled.length; i++) {
				if (settled[i].status === 'fulfilled') {
					actuallyDeleted.push(candidateIds[i]);
				}
			}
			if (actuallyDeleted.length > 0) {
				await markDeletedFn(actuallyDeleted);
			}
		}
	}
}

function createLifecycleHandlers(params: {
	ctx: SvexMutationCtx;
	guard: SvexUploadGuard | null;
	keepExisting: ReadonlySet<string>;
	acceptedIds: ReadonlyArray<GenericId<'_storage'>>;
	newlyUploadedIds: ReadonlyArray<GenericId<'_storage'>>;
	resolvedMeta: ReadonlyMap<string, SvexFileMetadata>;
	maxIssues: number;
	cleanupOnFail?: boolean;
	maxDeleteAgeMs?: number;
	canDeleteFn?: (id: string, meta: SvexFileMetadata) => boolean | Promise<boolean>;
	markDeletedFn?: (ids: SvexStorageIdInput) => Promise<void>;
	deleteFile?: (id: string) => Promise<void>;
}): { commit: () => Promise<void>; fail: SvexValidFailFn } {
	let committed = false;
	let failed = false;

	const commit = async (): Promise<void> => {
		if (committed || failed) return;
		committed = true;

		const acceptedSet = new Set<string>(params.acceptedIds);
		const removedOldIds: GenericId<'_storage'>[] = [];
		for (const oldId of params.keepExisting) {
			if (!acceptedSet.has(oldId)) {
				if (params.guard) {
					const allowed = await params.guard.canDeleteExisting(oldId);
					if (!allowed) continue;
				}
				removedOldIds.push(oldId as GenericId<'_storage'>);
			}
		}

		const tasks: Promise<void>[] = [];
		if (removedOldIds.length > 0) {
			const deleteFn =
				params.deleteFile ??
				((id: string) => params.ctx.storage.delete(id as GenericId<'_storage'>));
			const markDel = params.guard?.markDeleted ?? params.markDeletedFn;
			tasks.push(
				(async () => {
					const settled = await Promise.allSettled(removedOldIds.map((id) => deleteFn(id)));
					if (markDel) {
						const actuallyDeleted: GenericId<'_storage'>[] = [];
						for (let i = 0; i < settled.length; i++) {
							if (settled[i].status === 'fulfilled') {
								actuallyDeleted.push(removedOldIds[i]);
							}
						}
						if (actuallyDeleted.length > 0) {
							await markDel(actuallyDeleted);
						}
					}
				})()
			);
		}
		if (params.guard && params.acceptedIds.length > 0) {
			tasks.push(params.guard.markClaimed(params.acceptedIds, params.resolvedMeta));
		}

		if (tasks.length > 0) {
			await Promise.all(tasks);
		}
	};

	const fail: SvexValidFailFn = async (
		first: SvexFailInput,
		second?: string
	): Promise<SvexValidationPayload> => {
		// No borrar archivos ya confirmados con commit() ni repetir limpieza en llamadas duplicadas
		if (
			!committed &&
			!failed &&
			params.cleanupOnFail !== false &&
			params.newlyUploadedIds.length > 0
		) {
			failed = true;
			const now = Date.now();
			const safeToDelete: GenericId<'_storage'>[] = [];
			for (const id of params.newlyUploadedIds) {
				const meta = params.resolvedMeta.get(id);
				if (
					params.maxDeleteAgeMs !== undefined &&
					Number.isFinite(params.maxDeleteAgeMs) &&
					params.maxDeleteAgeMs >= 0 &&
					meta?.creationTime !== undefined &&
					now - meta.creationTime > params.maxDeleteAgeMs
				) {
					continue;
				}
				if (params.canDeleteFn && meta) {
					const allowed = await params.canDeleteFn(id, meta);
					if (!allowed) continue;
				}
				safeToDelete.push(id);
			}
			if (safeToDelete.length > 0) {
				const deleteFn =
					params.deleteFile ??
					((id: string) => params.ctx.storage.delete(id as GenericId<'_storage'>));
				const settled = await Promise.allSettled(safeToDelete.map((id) => deleteFn(id)));
				const markDel = params.guard?.markDeleted ?? params.markDeletedFn;
				if (markDel) {
					const deletedIds: GenericId<'_storage'>[] = [];
					for (let i = 0; i < settled.length; i++) {
						if (settled[i].status === 'fulfilled') {
							deletedIds.push(safeToDelete[i]);
						}
					}
					if (deletedIds.length > 0) {
						await markDel(deletedIds);
					}
				}
			}
		} else {
			failed = true;
		}

		return {
			__svex: 'validation',
			issues: normalizeFailInput(first, second, params.maxIssues)
		};
	};

	return { commit, fail };
}

/**
 * Validación sin archivos y sin excepción: retorna `{ ok: true, data } | { ok: false, issues }`.
 * Sanea strings (`\u0000`, control chars, BiDi overrides y NFC) por defecto (`sanitizeStrings: false` para desactivar).
 */
export async function svexSafeValid<Schema extends StandardSchemaV1>(
	schema: Schema,
	input: unknown,
	options?: { maxIssues?: number; sanitizeStrings?: boolean | SvexSanitizeOptions }
): Promise<SvexSafeValidResult<Schema>> {
	ensureGlobalFileShim();
	const shouldSanitize = options?.sanitizeStrings !== false;
	const prepared = shouldSanitize
		? svexSanitizeDeep(
				input,
				typeof options?.sanitizeStrings === 'object' ? options.sanitizeStrings : undefined
			)
		: input;
	const result = await schema['~standard'].validate(prepared);
	if (result.issues) {
		return {
			ok: false,
			issues: extractStandardIssues(result.issues, options?.maxIssues ?? DEFAULT_MAX_ISSUES)
		};
	}
	return {
		ok: true,
		data: result.value as InferSvexOutput<Schema>
	};
}

/**
 * Validación unificada de campos y archivos con 1 solo Standard Schema:
 *
 * - **Sin archivos (2 argumentos):** `const data = await svexValid(schema, args)` — sanea strings, valida y retorna `output` tipado, o lanza `ConvexError`.
 * - **Con archivos automático (callback — recomendado):** `return await svexValid(ctx, schema, args, [options,] async (data) => { ... })` —
 *   valida campos + archivos reales, limpia huérfanos si falla, intercepta `svexFail(...)` limpiando archivos nuevos sin `throw`
 *   y ejecuta `commit()` automáticamente al terminar el bloque.
 * - **Con archivos manual (sin callback):** `const res = await svexValid(ctx, schema, args, options?)` —
 *   retorna `{ ok: true, data, commit, fail } | { ok: false, error }` para control paso a paso.
 */
export function svexValid<Schema extends StandardSchemaV1>(
	schema: Schema,
	input: unknown,
	options?: { maxIssues?: number; sanitizeStrings?: boolean | SvexSanitizeOptions }
): Promise<InferSvexOutput<Schema>>;
export function svexValid<Schema extends StandardSchemaV1, Args, TResult>(
	ctx: SvexMutationCtx,
	schema: Schema,
	args: Args,
	handler: SvexValidHandler<Schema, TResult>
): Promise<Awaited<TResult> | SvexValidationPayload>;
export function svexValid<Schema extends StandardSchemaV1, Args, TResult>(
	ctx: SvexMutationCtx,
	schema: Schema,
	args: Args,
	options: SvexValidOptions | undefined,
	handler: SvexValidHandler<Schema, TResult>
): Promise<Awaited<TResult> | SvexValidationPayload>;
export function svexValid<Schema extends StandardSchemaV1, Args>(
	ctx: SvexMutationCtx,
	schema: Schema,
	args: Args,
	options?: SvexValidOptions
): Promise<SvexValidResult<Schema>>;
export async function svexValid<Schema extends StandardSchemaV1, TResult = unknown>(
	ctxOrSchema: SvexMutationCtx | Schema,
	schemaOrInput: unknown,
	maybeArgs?: unknown,
	optionsOrHandler?: SvexValidOptions | SvexValidHandler<Schema, TResult>,
	maybeHandler?: SvexValidHandler<Schema, TResult>
): Promise<
	InferSvexOutput<Schema> | SvexValidResult<Schema> | Awaited<TResult> | SvexValidationPayload
> {
	// Sobrecarga 1: svexValid(schema, input, options?) — sin archivos, lanza ConvexError
	if (isStandardSchema(ctxOrSchema)) {
		const simpleOpts = maybeArgs as
			{ maxIssues?: number; sanitizeStrings?: boolean | SvexSanitizeOptions } | undefined;
		const safe = await svexSafeValid(ctxOrSchema, schemaOrInput, simpleOpts);
		if (!safe.ok) {
			const payload: SvexValidationPayload = {
				__svex: 'validation',
				issues: safe.issues
			};
			throw new ConvexError(payload);
		}
		return safe.data;
	}

	const handler =
		typeof optionsOrHandler === 'function'
			? optionsOrHandler
			: typeof maybeHandler === 'function'
				? maybeHandler
				: undefined;
	const options = typeof optionsOrHandler === 'function' ? undefined : optionsOrHandler;

	const validationResult = await runConvexFileValidation(
		ctxOrSchema,
		schemaOrInput as Schema,
		maybeArgs,
		options
	);

	// Sobrecarga automática con callback: maneja `res.error`, intercepta `svexFail(...)` y hace `commit()` solo
	if (handler) {
		if (!validationResult.ok) {
			return validationResult.error;
		}
		try {
			const out = await handler(validationResult.data);
			if (isSvexValidationError(out)) {
				return await validationResult.fail(out.issues);
			}
			await validationResult.commit();
			return out;
		} catch (err) {
			if (
				(err instanceof ConvexError || (err instanceof Error && err.name === 'ConvexError')) &&
				'data' in err &&
				isSvexValidationError((err as { data: unknown }).data)
			) {
				return await validationResult.fail((err as { data: SvexValidationPayload }).data.issues);
			}
			throw err;
		}
	}

	return validationResult;
}

async function runConvexFileValidation<Schema extends StandardSchemaV1>(
	ctx: SvexMutationCtx,
	schema: Schema,
	maybeArgs: unknown,
	options?: SvexValidOptions
): Promise<SvexValidResult<Schema>> {
	const maxIssues = resolvePositiveInt(options?.maxIssues, DEFAULT_MAX_ISSUES);
	const maxFiles = resolvePositiveInt(options?.maxFiles, DEFAULT_MAX_FILES);
	const maxSniffBytes = resolvePositiveInt(options?.maxSniffBytes, DEFAULT_MAX_SNIFF_BYTES);
	const keepExisting = normalizeStorageIdSet(options?.keepExisting);

	// Corte anti-DoS inmediato O(maxFiles) cuando se usa `options.files` antes de sanear o recorrer todo el schema
	if (options?.files && countExplicitFileEntries(maybeArgs, options.files, maxFiles) > maxFiles) {
		return {
			ok: false,
			error: {
				__svex: 'validation',
				issues: [
					{
						path: '$form',
						message: `Se excedió el límite máximo de ${maxFiles} archivos por solicitud`
					}
				]
			}
		};
	}

	const shouldSanitize = options?.sanitizeStrings !== false;
	const args = shouldSanitize
		? svexSanitizeDeep(
				maybeArgs,
				typeof options?.sanitizeStrings === 'object' ? options.sanitizeStrings : undefined
			)
		: maybeArgs;

	// Pasada 1: ejecutar el schema directamente sobre args
	ensureGlobalFileShim();
	const firstResult = await schema['~standard'].validate(args);
	const fileEntries = await detectFileEntries(
		schema,
		args,
		firstResult.issues,
		options?.files,
		maxFiles
	);

	// Fast-path cuando no llegan archivos nuevos/conservados en args
	if (fileEntries.length === 0) {
		if (firstResult.issues) {
			return {
				ok: false,
				error: {
					__svex: 'validation',
					issues: extractStandardIssues(firstResult.issues, maxIssues)
				}
			};
		}
		const shouldPreserveOmitted =
			keepExisting.size > 0 &&
			options?.keepExistingMode === 'preserve-when-omitted' &&
			!(await hasExplicitClearedFileField(schema, args, options?.files));
		const effectiveKeepExisting = shouldPreserveOmitted ? new Set<string>() : keepExisting;
		// Si se editaron y quitaron TODOS los archivos previos (`keepExisting` no vacío), preparar `commit()`
		const guard = effectiveKeepExisting.size > 0 ? await resolveAutoGuard(ctx, options) : null;
		const lifecycle = createLifecycleHandlers({
			ctx,
			guard,
			keepExisting: effectiveKeepExisting,
			acceptedIds: [],
			newlyUploadedIds: [],
			resolvedMeta: new Map(),
			maxIssues,
			cleanupOnFail: options?.cleanupOnFail,
			maxDeleteAgeMs: options?.maxDeleteAgeMs,
			deleteFile: options?.deleteFile
		});
		return {
			ok: true,
			data: firstResult.value as ReplaceFilesWithStorageIds<InferSvexOutput<Schema>>,
			commit: lifecycle.commit,
			fail: lifecycle.fail
		};
	}

	const uniqueStorageIds = new Set<string>(fileEntries.map((entry) => entry.storageId));
	const resolvedMeta = new Map<string, SvexFileMetadata>();
	const unauthorizedIds = new Set<string>();
	const invalidMetaIds = new Set<string>();
	const sha256MismatchIds = new Set<string>();
	const preflightIssues: SvexIssue[] = [];

	// Protección anti-DoS por cantidad abusiva de entradas o IDs únicos de archivo
	if (fileEntries.length > maxFiles || uniqueStorageIds.size > maxFiles) {
		return {
			ok: false,
			error: {
				__svex: 'validation',
				issues: [
					{
						path: '$form',
						message: `Se excedió el límite máximo de ${maxFiles} archivos por solicitud`
					}
				]
			}
		};
	}

	// Activar guard integrado solo cuando hay archivos y `guard` está configurado
	const autoGuard = await resolveAutoGuard(ctx, options);

	const verifyOwnershipFn =
		autoGuard && options?.verifyFileOwnership
			? async (id: string, meta: SvexFileMetadata) =>
					(await autoGuard.verifyFileOwnership(id, meta)) &&
					(await options.verifyFileOwnership!(id, meta))
			: (autoGuard?.verifyFileOwnership ?? options?.verifyFileOwnership);

	const canDeleteFn =
		autoGuard && options?.canDeleteFile
			? async (id: string, meta: SvexFileMetadata) =>
					(await autoGuard.canDeleteFile(id, meta)) && (await options.canDeleteFile!(id, meta))
			: (autoGuard?.canDeleteFile ?? options?.canDeleteFile);
	const markDeletedFn =
		autoGuard?.markDeleted ?? (options as Partial<SvexUploadGuard> | undefined)?.markDeleted;

	// Resolver metadatos reales desde Convex _storage (o hook resolveFile) en paralelo
	const resolveFn = options?.resolveFile ?? ((id: string) => readConvexStorageMeta(ctx, id));
	const metaResults = await Promise.all(
		Array.from(uniqueStorageIds).map(async (id) => {
			const meta = await resolveFn(id);
			return [id, meta] as const;
		})
	);

	let totalBytes = 0;
	const validMetaEntries: Array<[string, SvexFileMetadata]> = [];
	for (const [id, meta] of metaResults) {
		if (meta === null) continue;
		resolvedMeta.set(id, meta);
		if (!Number.isInteger(meta.size) || meta.size < 0) {
			invalidMetaIds.add(id);
			continue;
		}
		validMetaEntries.push([id, meta]);
	}

	// Comprobar propiedad + SHA-256 en paralelo antes de leer bytes del storage
	await Promise.all(
		validMetaEntries.map(async ([id, meta]) => {
			if (verifyOwnershipFn) {
				const owned = await verifyOwnershipFn(id, meta);
				if (!owned) {
					unauthorizedIds.add(id);
					return;
				}
			}
			if (options?.expectedSha256 !== undefined) {
				const hasExpected = Object.prototype.hasOwnProperty.call(options.expectedSha256, id);
				// Todo archivo NUEVO debe traer su hash cuando `expectedSha256` está habilitado (bloquea bypass con `{}` u omisión)
				if (hasExpected || !keepExisting.has(id)) {
					const expectedHash = hasExpected ? options.expectedSha256[id] : undefined;
					if (!expectedHash || !meta.sha256 || !timingSafeEqualSha256(meta.sha256, expectedHash)) {
						sha256MismatchIds.add(id);
						return;
					}
				}
			}
		})
	);

	const eligibleForSniff: Array<[string, SvexFileMetadata]> = [];
	for (const [id, meta] of validMetaEntries) {
		if (unauthorizedIds.has(id) || sha256MismatchIds.has(id)) continue;
		totalBytes += meta.size;
		eligibleForSniff.push([id, meta]);
	}

	const exceedsTotalBytes =
		options?.maxTotalBytes !== undefined &&
		Number.isFinite(options.maxTotalBytes) &&
		options.maxTotalBytes >= 0 &&
		totalBytes > options.maxTotalBytes;

	// Solo leer magic bytes si no excede presupuesto total y sniffMime está activo (`true` por defecto en Convex _storage)
	const shouldSniffMime = options?.sniffMime ?? !options?.resolveFile;
	const cachedMimeFn =
		autoGuard?.getCachedDetectedMime ??
		(options as Partial<SvexUploadGuard> | undefined)?.getCachedDetectedMime;
	const virtualFilesById = new Map<string, File>();
	if (!exceedsTotalBytes) {
		const effectiveMimes = await Promise.all(
			eligibleForSniff.map(async ([id, meta]) => {
				const mime = await resolveEffectiveMime(
					ctx,
					id,
					meta,
					shouldSniffMime,
					keepExisting.has(id),
					maxSniffBytes,
					cachedMimeFn
				);
				return [id, meta.size, mime] as const;
			})
		);
		for (const [id, size, mime] of effectiveMimes) {
			virtualFilesById.set(id, createVirtualFile(id, size, mime));
		}
	}

	// Construir clon de args sustituyendo cada storageId por su File virtual (0 bytes RAM)
	const clonedArgs = isPlainRecord(args) ? cloneContainerValue(args) : {};
	const missingMessage = options?.missingFileMessage ?? 'Archivo no encontrado o eliminado';
	const unauthorizedMessage =
		options?.unauthorizedFileMessage ?? 'No tienes permiso para usar este archivo';
	const sha256Message =
		options?.sha256MismatchMessage ?? 'La integridad del archivo (SHA-256) no coincide';

	for (const entry of fileEntries) {
		if (unauthorizedIds.has(entry.storageId)) {
			preflightIssues.push({ path: entry.dotPath, message: unauthorizedMessage });
			continue;
		}
		if (sha256MismatchIds.has(entry.storageId)) {
			preflightIssues.push({ path: entry.dotPath, message: sha256Message });
			continue;
		}
		if (invalidMetaIds.has(entry.storageId)) {
			preflightIssues.push({ path: entry.dotPath, message: 'Metadatos de archivo inválidos' });
			continue;
		}
		if (!resolvedMeta.has(entry.storageId)) {
			preflightIssues.push({ path: entry.dotPath, message: missingMessage });
			continue;
		}
		const virtualFile = virtualFilesById.get(entry.storageId);
		if (virtualFile) {
			setByPath(clonedArgs, entry.segments, virtualFile);
		}
	}

	if (exceedsTotalBytes) {
		preflightIssues.push({
			path: '$form',
			message:
				options?.maxTotalBytesMessage ??
				`El tamaño total de los archivos excede el límite permitido (${options?.maxTotalBytes} bytes)`
		});
	}

	if (preflightIssues.length > 0) {
		await cleanupRejectedUploads(
			ctx,
			uniqueStorageIds,
			resolvedMeta,
			keepExisting,
			unauthorizedIds,
			options,
			canDeleteFn,
			markDeletedFn
		);
		return {
			ok: false,
			error: {
				__svex: 'validation',
				issues: preflightIssues.slice(0, maxIssues)
			}
		};
	}

	// Pasada 2: re-validar el schema completo con los File virtuales (incluye .refine / v.check)
	const secondResult = await schema['~standard'].validate(clonedArgs);
	if (secondResult.issues) {
		await cleanupRejectedUploads(
			ctx,
			uniqueStorageIds,
			resolvedMeta,
			keepExisting,
			unauthorizedIds,
			options,
			canDeleteFn,
			markDeletedFn
		);
		return {
			ok: false,
			error: {
				__svex: 'validation',
				issues: extractStandardIssues(secondResult.issues, maxIssues)
			}
		};
	}

	// Todo válido: restaurar los Id<'_storage'> originales sobre el output ya transformado (.trim, coerce, etc.)
	const output = cloneContainerValue(secondResult.value);
	const acceptedIds: GenericId<'_storage'>[] = [];
	const seenAccepted = new Set<string>();

	if (isPlainRecord(output)) {
		for (const entry of fileEntries) {
			const outVal = getByPath(output, entry.segments);
			if (outVal instanceof File) {
				setByPath(output, entry.segments, entry.storageId);
				if (!seenAccepted.has(entry.storageId)) {
					seenAccepted.add(entry.storageId);
					acceptedIds.push(entry.storageId as GenericId<'_storage'>);
				}
			}
		}
	}

	const newlyUploadedIds = acceptedIds.filter(
		(id) => !keepExisting.has(id) && !unauthorizedIds.has(id)
	);

	const lifecycle = createLifecycleHandlers({
		ctx,
		guard: autoGuard,
		keepExisting,
		acceptedIds,
		newlyUploadedIds,
		resolvedMeta,
		maxIssues,
		cleanupOnFail: options?.cleanupOnFail,
		maxDeleteAgeMs: options?.maxDeleteAgeMs,
		canDeleteFn,
		markDeletedFn,
		deleteFile: options?.deleteFile
	});

	return {
		ok: true,
		data: output as ReplaceFilesWithStorageIds<InferSvexOutput<Schema>>,
		commit: lifecycle.commit,
		fail: lifecycle.fail
	};
}

/**
 * Borra archivos de `_storage` y, salvo `{ guard: false }`, elimina también sus registros de `svex_upload_guard`.
 */
export async function svexDeleteFiles(
	ctx: SvexMutationCtx,
	storageIds: SvexStorageIdInput,
	options?: { guard?: boolean | SvexUploadGuardOptions; deleteFile?: (id: string) => Promise<void> }
): Promise<void> {
	const ids = Array.from(normalizeStorageIdSet(storageIds));
	if (ids.length === 0) {
		return;
	}

	const deleteFn =
		options?.deleteFile ?? ((id: string) => ctx.storage.delete(id as GenericId<'_storage'>));

	let guard: SvexUploadGuard | null = null;
	let enforceGuardCheck = false;
	if (options?.guard !== false && isUploadsCtx(ctx)) {
		const explicitGuard = typeof options?.guard === 'object' ? options.guard : undefined;
		const guardOpts: SvexUploadGuardOptions = explicitGuard ? { ...explicitGuard } : {};
		if (guardOpts.ownerId === undefined && typeof ctx.auth?.getUserIdentity === 'function') {
			const identity = await ctx.auth.getUserIdentity();
			if (identity?.subject) {
				guardOpts.ownerId = identity.subject;
			}
		}
		// Aplicar verificación de propiedad/propósito/registro cuando hay sesión autenticada o guard explícito
		enforceGuardCheck = explicitGuard !== undefined || guardOpts.ownerId !== undefined;
		guard = svexCreateUploadGuard(ctx, guardOpts);
	}

	const allowedIds: GenericId<'_storage'>[] = [];
	for (const id of ids) {
		if (guard && enforceGuardCheck) {
			const allowed = await guard.canDeleteExisting(id);
			if (!allowed) continue;
		}
		allowedIds.push(id as GenericId<'_storage'>);
	}

	if (allowedIds.length === 0) {
		return;
	}

	const settled = await Promise.allSettled(allowedIds.map((id) => deleteFn(id)));
	if (guard) {
		const actuallyDeleted: GenericId<'_storage'>[] = [];
		for (let i = 0; i < settled.length; i++) {
			if (settled[i].status === 'fulfilled') {
				actuallyDeleted.push(allowedIds[i]);
			}
		}
		if (actuallyDeleted.length > 0) {
			await guard.markDeleted(actuallyDeleted);
		}
	}
}

export interface SvexServerToolkit {
	valid<Schema extends StandardSchemaV1>(
		schema: Schema,
		input: unknown,
		options?: { maxIssues?: number; sanitizeStrings?: boolean | SvexSanitizeOptions }
	): Promise<InferSvexOutput<Schema>>;
	valid<Schema extends StandardSchemaV1, Args, TResult>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		handler: SvexValidHandler<Schema, TResult>
	): Promise<Awaited<TResult> | SvexValidationPayload>;
	valid<Schema extends StandardSchemaV1, Args, TResult>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		options: SvexValidOptions | undefined,
		handler: SvexValidHandler<Schema, TResult>
	): Promise<Awaited<TResult> | SvexValidationPayload>;
	valid<Schema extends StandardSchemaV1, Args>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		options?: SvexValidOptions
	): Promise<SvexValidResult<Schema>>;
	safeValid: typeof svexSafeValid;
	fail: typeof svexFail;
	failForm: typeof svexFailForm;
	failIssues: typeof svexFailIssues;
	msg: typeof svexMsg;
	cleanupFiles: typeof svexCleanupFiles;
	/** Borra archivos de `_storage` y, si `guard` está activo, elimina también sus filas de `svex_upload_guard`. */
	deleteFiles: (ctx: SvexMutationCtx, storageIds: SvexStorageIdInput) => Promise<void>;
	returnValidator: typeof svexReturn;
}

/**
 * Crea una instancia reutilizable de `svexvalid/convex` con opciones por defecto para todo tu proyecto
 * (ej. `export const svex = createSvex({ guard: true, sniffMime: true })`).
 */
export function createSvex(defaults: SvexValidOptions = {}): SvexServerToolkit {
	function valid<Schema extends StandardSchemaV1>(
		schema: Schema,
		input: unknown,
		options?: { maxIssues?: number; sanitizeStrings?: boolean | SvexSanitizeOptions }
	): Promise<InferSvexOutput<Schema>>;
	function valid<Schema extends StandardSchemaV1, Args, TResult>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		handler: SvexValidHandler<Schema, TResult>
	): Promise<Awaited<TResult> | SvexValidationPayload>;
	function valid<Schema extends StandardSchemaV1, Args, TResult>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		options: SvexValidOptions | undefined,
		handler: SvexValidHandler<Schema, TResult>
	): Promise<Awaited<TResult> | SvexValidationPayload>;
	function valid<Schema extends StandardSchemaV1, Args>(
		ctx: SvexMutationCtx,
		schema: Schema,
		args: Args,
		options?: SvexValidOptions
	): Promise<SvexValidResult<Schema>>;
	function valid<Schema extends StandardSchemaV1, TResult = unknown>(
		ctxOrSchema: SvexMutationCtx | Schema,
		schemaOrInput: unknown,
		maybeArgs?: unknown,
		optionsOrHandler?: SvexValidOptions | SvexValidHandler<Schema, TResult>,
		maybeHandler?: SvexValidHandler<Schema, TResult>
	): Promise<
		InferSvexOutput<Schema> | SvexValidResult<Schema> | Awaited<TResult> | SvexValidationPayload
	> {
		if (isStandardSchema(ctxOrSchema)) {
			const mergedSimple = {
				...(defaults.maxIssues !== undefined ? { maxIssues: defaults.maxIssues } : {}),
				...(defaults.sanitizeStrings !== undefined
					? { sanitizeStrings: defaults.sanitizeStrings }
					: {}),
				...((maybeArgs as Record<string, unknown> | undefined) ?? {})
			};
			return svexValid(ctxOrSchema, schemaOrInput, mergedSimple);
		}
		const handler =
			typeof optionsOrHandler === 'function'
				? optionsOrHandler
				: typeof maybeHandler === 'function'
					? maybeHandler
					: undefined;
		const options = typeof optionsOrHandler === 'function' ? undefined : optionsOrHandler;
		const mergedGuard =
			options?.guard !== undefined
				? typeof options.guard === 'object' && typeof defaults.guard === 'object'
					? { ...defaults.guard, ...options.guard }
					: options.guard
				: defaults.guard;
		const mergedOpts: SvexValidOptions = {
			...defaults,
			...options,
			...(mergedGuard !== undefined ? { guard: mergedGuard } : {})
		};
		if (handler) {
			return svexValid(ctxOrSchema, schemaOrInput as Schema, maybeArgs, mergedOpts, handler);
		}
		return svexValid(ctxOrSchema, schemaOrInput as Schema, maybeArgs, mergedOpts);
	}

	return {
		valid,
		safeValid: (schema, input, opts) =>
			svexSafeValid(schema, input, {
				...(defaults.maxIssues !== undefined ? { maxIssues: defaults.maxIssues } : {}),
				...(defaults.sanitizeStrings !== undefined
					? { sanitizeStrings: defaults.sanitizeStrings }
					: {}),
				...opts
			}),
		fail: svexFail,
		failForm: svexFailForm,
		failIssues: svexFailIssues,
		msg: svexMsg,
		cleanupFiles: svexCleanupFiles,
		async deleteFiles(ctx, storageIds) {
			await svexDeleteFiles(ctx, storageIds, {
				...(defaults.guard !== undefined ? { guard: defaults.guard } : {}),
				...(defaults.deleteFile ? { deleteFile: defaults.deleteFile } : {})
			});
		},
		returnValidator: svexReturn
	};
}
