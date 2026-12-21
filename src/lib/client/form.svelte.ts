import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { untrack } from 'svelte';
import { createAttachmentKey, type Attachment } from 'svelte/attachments';
import { normalizeFailInput, sanitizeIssueList } from '../shared/fail.js';
import { detectFileEntries } from '../shared/file-detect.js';
import { isDangerousWebMime, isSafeInlineImageMime } from '../shared/mime.js';
import {
	cloneContainerValue,
	extractPathSegments,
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
	isSvexMessage,
	isSvexValidationError,
	type SvexFailInput,
	type SvexIssue
} from '../shared/protocol.js';
import { DEFAULT_MAX_ISSUES, extractStandardIssues } from '../shared/standard.js';
import {
	createConvexClientResolver,
	getSvexValidConfig,
	parseServerError
} from './config.svelte.js';
import {
	focusFirstInvalidControl,
	isFileInput,
	isFormControl,
	isSafePreviewUrl,
	syncControlValue,
	readControlValue,
	type FormControlElement
} from './dom.js';
import {
	computeProgress,
	createZeroProgress,
	executeUploadSource,
	registerUploadedFile,
	resolveSafeArgsRecord
} from './upload.svelte.js';
import type {
	InferFormInput,
	InferFormOutput,
	SvexBaseFormOptions,
	SvexCheckMutationCompatibility,
	SvexClientMessage,
	SvexClientSubmitHandler,
	SvexConvexClient,
	SvexEditableInput,
	SvexErrorsProxy,
	SvexExistingFile,
	SvexFieldPaths,
	SvexFieldProps,
	SvexFieldValueAtPath,
	SvexFileItem,
	SvexFormController,
	SvexFormElementHandle,
	SvexFormError,
	SvexFormForOverrides,
	SvexFormOptions,
	SvexNormalizedOutput,
	SvexRadioFieldProps,
	SvexResolvedHandlerResult,
	SvexSetIssuesOptions,
	SvexSubmitContext,
	SvexSubmitResult,
	SvexUploadOption,
	SvexUploadProgress,
	SvexUploadSource,
	SvexValidateMode,
	SvexValidateResult
} from './types.js';

const CONVEX_FUNCTION_NAME_SYMBOL = Symbol.for('functionName');
const FIELD_ATTACH_KEY = createAttachmentKey();
const FORM_ATTACH_KEY = createAttachmentKey();

export function isConvexFunctionRef(value: unknown): value is FunctionReference<'mutation'> {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	if (Object.prototype.toString.call(value) === '[object FunctionReference]') {
		return true;
	}
	try {
		const symVal = (value as Record<PropertyKey, unknown>)[CONVEX_FUNCTION_NAME_SYMBOL];
		if (typeof symVal === 'string' && symVal.length > 0) {
			return true;
		}
	} catch {
		return false;
	}
	return (
		Object.prototype.hasOwnProperty.call(value, '_type') &&
		(value as { _type?: unknown })._type === 'mutation'
	);
}

function isExistingFileRef(value: unknown): value is SvexExistingFile {
	return (
		isPlainRecord(value) &&
		typeof value.storageId === 'string' &&
		value.storageId.length > 0 &&
		!(value instanceof File)
	);
}

function deepCloneEditableInternal<T>(
	value: T,
	depth: number,
	ancestors: WeakSet<object>,
	budget: { count: number }
): T {
	if (
		depth > MAX_PATH_DEPTH ||
		budget.count >= MAX_TRAVERSAL_NODES ||
		value === null ||
		typeof value !== 'object'
	) {
		return value;
	}
	if (
		value instanceof File ||
		value instanceof Blob ||
		value instanceof Date ||
		value instanceof RegExp
	) {
		return value;
	}
	const objRef = value as object;
	if (ancestors.has(objRef)) {
		return (Array.isArray(value) ? [] : {}) as unknown as T;
	}
	if (Array.isArray(value)) {
		budget.count++;
		ancestors.add(objRef);
		try {
			const cloned: unknown[] = value.map((item: unknown) =>
				deepCloneEditableInternal(item, depth + 1, ancestors, budget)
			);
			return cloned as unknown as T;
		} finally {
			ancestors.delete(objRef);
		}
	}
	if (!isPlainObject(value)) {
		return value;
	}
	budget.count++;
	ancestors.add(objRef);
	try {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (isForbiddenPathKey(k)) continue;
			out[k] = deepCloneEditableInternal(v, depth + 1, ancestors, budget);
		}
		return out as T;
	} finally {
		ancestors.delete(objRef);
	}
}

function deepCloneEditable<T>(value: T): T {
	return deepCloneEditableInternal(value, 0, new WeakSet<object>(), { count: 0 });
}

function areValuesEqual(
	a: unknown,
	b: unknown,
	depth = 0,
	seen: WeakSet<object> = new WeakSet(),
	budget: { count: number } = { count: 0 }
): boolean {
	if (Object.is(a, b)) return true;
	if (depth > MAX_PATH_DEPTH || budget.count >= MAX_TRAVERSAL_NODES) return false;
	if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
		return false;
	}
	if (a instanceof Date && b instanceof Date) {
		return Object.is(a.getTime(), b.getTime());
	}
	if (a instanceof RegExp && b instanceof RegExp) {
		return a.source === b.source && a.flags === b.flags;
	}
	if (a instanceof File || b instanceof File) {
		return a === b;
	}
	budget.count++;
	if (seen.has(a)) return true;
	seen.add(a);
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
			return false;
		}
		for (let i = 0; i < a.length; i++) {
			if (!areValuesEqual(a[i], b[i], depth + 1, seen, budget)) return false;
		}
		return true;
	}
	if (!isPlainObject(a) || !isPlainObject(b)) {
		return false;
	}
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	for (const k of keysA) {
		if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
		if (!areValuesEqual(a[k], b[k], depth + 1, seen, budget)) {
			return false;
		}
	}
	return true;
}

function toClientValidationFile(ref: SvexExistingFile): File {
	const name = ref.name ?? ref.storageId;
	const type = ref.type ?? '';
	const file = new File([], name, { type });
	if (typeof ref.size === 'number' && Number.isFinite(ref.size) && ref.size >= 0) {
		Object.defineProperty(file, 'size', {
			value: ref.size,
			configurable: true,
			enumerable: true
		});
	}
	return file;
}

/**
 * Construye una instantánea plana de `data` (desenvuelve proxies `$state`) preservando `File` reales
 * y convirtiendo `SvexExistingFile` (archivos ya guardados en BD al editar) en `File` virtuales
 * para que las reglas del schema (`maxLength`, `minLength`, `mimeType`, `maxSize`) funcionen al editar.
 */
function buildValidationSnapshotInternal(
	value: unknown,
	depth: number,
	ancestors: WeakSet<object>,
	budget: { count: number }
): unknown {
	if (
		depth > MAX_PATH_DEPTH ||
		budget.count >= MAX_TRAVERSAL_NODES ||
		value === null ||
		typeof value !== 'object'
	) {
		return value;
	}
	if (
		value instanceof File ||
		value instanceof Blob ||
		value instanceof Date ||
		value instanceof RegExp
	) {
		return value;
	}
	if (isExistingFileRef(value)) {
		return toClientValidationFile(value);
	}
	if (ancestors.has(value)) {
		return Array.isArray(value) ? [] : {};
	}
	if (Array.isArray(value)) {
		budget.count++;
		ancestors.add(value);
		try {
			return value.map((item) =>
				buildValidationSnapshotInternal(item, depth + 1, ancestors, budget)
			);
		} finally {
			ancestors.delete(value);
		}
	}
	if (!isPlainObject(value)) {
		return value;
	}
	budget.count++;
	ancestors.add(value);
	try {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (isForbiddenPathKey(k)) continue;
			out[k] = buildValidationSnapshotInternal(v, depth + 1, ancestors, budget);
		}
		return out;
	} finally {
		ancestors.delete(value);
	}
}

function buildValidationSnapshot(value: unknown): unknown {
	return buildValidationSnapshotInternal(value, 0, new WeakSet<object>(), { count: 0 });
}

type PendingUploadEntry = {
	segments: PathKey[];
	rootField: string;
	file: File;
};

type ExistingStorageEntry = {
	segments: PathKey[];
	storageId: string;
};

type TrackedExistingEntry = {
	segments: PathKey[];
	storageId: string;
	name?: string;
	type?: string;
	size?: number;
	hasExplicitType: boolean;
	hasExplicitSize: boolean;
};

const SAFE_PLACEHOLDER_MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

function collectExistingMetaInValue(
	value: unknown,
	segments: PathKey[],
	out: Map<string, TrackedExistingEntry>,
	depth = 0,
	ancestors: WeakSet<object> = new WeakSet(),
	budget: { count: number } = { count: 0 }
): void {
	if (
		depth > MAX_PATH_DEPTH ||
		budget.count >= MAX_TRAVERSAL_NODES ||
		value === null ||
		typeof value !== 'object'
	) {
		return;
	}
	if (isExistingFileRef(value)) {
		const hasExplicitType = typeof value.type === 'string' && value.type.length > 0;
		const hasExplicitSize =
			typeof value.size === 'number' && Number.isFinite(value.size) && value.size >= 0;
		out.set(JSON.stringify(segments), {
			segments,
			storageId: value.storageId,
			name: value.name,
			type: hasExplicitType ? value.type : undefined,
			size: hasExplicitSize ? value.size : undefined,
			hasExplicitType,
			hasExplicitSize
		});
		return;
	}
	if (
		value instanceof File ||
		value instanceof Blob ||
		value instanceof Date ||
		value instanceof RegExp
	) {
		return;
	}
	if (ancestors.has(value)) return;
	if (Array.isArray(value)) {
		budget.count++;
		ancestors.add(value);
		try {
			for (let i = 0; i < value.length && budget.count < MAX_TRAVERSAL_NODES; i++) {
				collectExistingMetaInValue(value[i], [...segments, i], out, depth + 1, ancestors, budget);
			}
		} finally {
			ancestors.delete(value);
		}
		return;
	}
	if (!isPlainObject(value)) return;
	budget.count++;
	ancestors.add(value);
	try {
		for (const [k, v] of Object.entries(value)) {
			if (budget.count >= MAX_TRAVERSAL_NODES) break;
			if (isForbiddenPathKey(k)) continue;
			collectExistingMetaInValue(v, [...segments, k], out, depth + 1, ancestors, budget);
		}
	} finally {
		ancestors.delete(value);
	}
}

function pickValidMimeFromList(list: unknown): string | undefined {
	if (!Array.isArray(list)) return undefined;
	for (const item of list) {
		if (typeof item === 'string' && SAFE_PLACEHOLDER_MIME_RE.test(item.trim())) {
			return item.trim().toLowerCase();
		}
	}
	return undefined;
}

function collectExistingMetadataPatches(
	issue: StandardSchemaV1.Issue,
	existingMap: ReadonlyMap<string, TrackedExistingEntry>,
	patches: Map<string, { type?: string; size?: number }>,
	parentSegments: ReadonlyArray<PathKey> = [],
	depth = 0
): void {
	if (depth > 6 || !isPlainRecord(issue)) return;
	const ownSegments = extractPathSegments(issue.path);
	const effectiveSegments =
		parentSegments.length > 0 ? [...parentSegments, ...ownSegments] : ownSegments;
	const key = JSON.stringify(effectiveSegments);
	const entry = existingMap.get(key);

	if (entry) {
		const patch = patches.get(key) ?? {};
		let changed = false;

		if (!entry.hasExplicitType && patch.type === undefined) {
			// Valibot `v.mimeType([...])` o Zod v4 `z.file().mime(...)`
			const mimeCandidate =
				issue.type === 'mime_type'
					? pickValidMimeFromList(issue.requirement)
					: issue.code === 'invalid_value'
						? pickValidMimeFromList(issue.values)
						: undefined;
			if (mimeCandidate) {
				patch.type = mimeCandidate;
				changed = true;
			}
		}

		if (!entry.hasExplicitSize && patch.size === undefined) {
			if (
				issue.type === 'min_size' &&
				typeof issue.requirement === 'number' &&
				Number.isFinite(issue.requirement) &&
				issue.requirement >= 0
			) {
				patch.size = issue.requirement;
				changed = true;
			} else if (
				issue.origin === 'file' &&
				issue.code === 'too_small' &&
				typeof issue.minimum === 'number' &&
				Number.isFinite(issue.minimum) &&
				issue.minimum >= 0
			) {
				patch.size = issue.inclusive === false ? issue.minimum + 1 : issue.minimum;
				changed = true;
			}
		}

		if (changed) {
			patches.set(key, patch);
		}
	}

	if (Array.isArray(issue.issues)) {
		for (const sub of issue.issues) {
			collectExistingMetadataPatches(
				sub as StandardSchemaV1.Issue,
				existingMap,
				patches,
				effectiveSegments,
				depth + 1
			);
		}
	}
	if (Array.isArray(issue.errors)) {
		for (const branch of issue.errors) {
			if (Array.isArray(branch)) {
				for (const sub of branch) {
					collectExistingMetadataPatches(
						sub as StandardSchemaV1.Issue,
						existingMap,
						patches,
						effectiveSegments,
						depth + 1
					);
				}
			} else {
				collectExistingMetadataPatches(
					branch as StandardSchemaV1.Issue,
					existingMap,
					patches,
					effectiveSegments,
					depth + 1
				);
			}
		}
	}
}

/**
 * Ejecuta el Standard Schema en el cliente soportando archivos ya existentes en BD al editar:
 * - Convierte `Id<'_storage'>` en texto plano (ej. `initial: () => doc` con `imagenesIds: ['st_1', 'st_3']`)
 *   en `File` virtuales únicamente en rutas donde el schema espera `File`.
 * - Para referencias existentes cuya metadata (`type` o `size`) no vino desde la query de Convex,
 *   evita falsos bloqueos de `mimeType`/`minSize` en cliente (el servidor siempre revalida contra `_storage` real),
 *   manteniendo 100 % estricta toda validación sobre archivos nuevos (`File` reales) y reglas de array (`minLength`/`maxLength`).
 */
async function validateSchemaForClient<Schema extends StandardSchemaV1>(
	schema: Schema,
	snapshot: unknown,
	rawData: unknown
): Promise<{
	validation: StandardSchemaV1.Result<unknown>;
	detectedStringExisting: ExistingStorageEntry[];
}> {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const existingMap = new Map<string, TrackedExistingEntry>();
	collectExistingMetaInValue(rawData, [], existingMap);

	let workingSnapshot = snapshot;
	const detectedStringExisting: ExistingStorageEntry[] = [];
	let validation = await schema['~standard'].validate(workingSnapshot);

	if (validation.issues && isPlainRecord(workingSnapshot)) {
		const detected = await detectFileEntries(
			schema,
			workingSnapshot,
			validation.issues,
			undefined,
			100
		);
		if (detected.length > 0) {
			const cloned = cloneContainerValue(workingSnapshot);
			let replacedAny = false;
			for (const item of detected) {
				if (getByPath(rawData, item.segments) !== item.storageId) continue;
				const virtual = toClientValidationFile({ storageId: item.storageId });
				if (setByPath(cloned, item.segments, virtual)) {
					replacedAny = true;
					detectedStringExisting.push({ segments: item.segments, storageId: item.storageId });
					existingMap.set(JSON.stringify(item.segments), {
						segments: item.segments,
						storageId: item.storageId,
						hasExplicitType: false,
						hasExplicitSize: false
					});
				}
			}
			if (replacedAny) {
				workingSnapshot = cloned;
				validation = await schema['~standard'].validate(workingSnapshot);
			}
		}
	}

	// Hasta 2 pasadas acotadas si un archivo existente sin `type`/`size` choca primero con `mime` y luego con `minSize`
	for (let pass = 0; pass < 2; pass++) {
		if (!validation.issues || existingMap.size === 0 || !isPlainRecord(workingSnapshot)) {
			break;
		}
		const patches = new Map<string, { type?: string; size?: number }>();
		for (const issue of validation.issues) {
			collectExistingMetadataPatches(issue, existingMap, patches);
		}
		if (patches.size === 0) {
			break;
		}
		const cloned = cloneContainerValue(workingSnapshot);
		let appliedAny = false;
		for (const [key, patch] of patches.entries()) {
			const entry = existingMap.get(key);
			if (!entry) continue;
			const nextType = patch.type ?? entry.type;
			const nextSize = patch.size ?? entry.size;
			entry.type = nextType;
			entry.size = nextSize;
			if (patch.type !== undefined) entry.hasExplicitType = true;
			if (patch.size !== undefined) entry.hasExplicitSize = true;
			const virtual = toClientValidationFile({
				storageId: entry.storageId,
				name: entry.name,
				type: nextType,
				size: nextSize
			});
			if (setByPath(cloned, entry.segments, virtual)) {
				appliedAny = true;
			}
		}
		if (!appliedAny) break;
		workingSnapshot = cloned;
		validation = await schema['~standard'].validate(workingSnapshot);
	}

	return { validation, detectedStringExisting };
}

function scanFilesInValue(
	value: unknown,
	segments: PathKey[],
	uploads: PendingUploadEntry[],
	existing: ExistingStorageEntry[],
	depth = 0,
	ancestors: WeakSet<object> = new WeakSet(),
	budget: { count: number } = { count: 0 }
): void {
	if (
		depth > MAX_PATH_DEPTH ||
		budget.count >= MAX_TRAVERSAL_NODES ||
		value === null ||
		typeof value !== 'object'
	) {
		return;
	}
	if (value instanceof File) {
		const rootField = segments.length > 0 ? String(segments[0]) : '';
		uploads.push({ segments, rootField, file: value });
		return;
	}
	if (isExistingFileRef(value)) {
		existing.push({ segments, storageId: value.storageId });
		return;
	}
	if (value instanceof Blob || value instanceof Date || value instanceof RegExp) {
		return;
	}
	if (ancestors.has(value)) {
		return;
	}
	if (Array.isArray(value)) {
		budget.count++;
		ancestors.add(value);
		try {
			for (let i = 0; i < value.length && budget.count < MAX_TRAVERSAL_NODES; i++) {
				scanFilesInValue(
					value[i],
					[...segments, i],
					uploads,
					existing,
					depth + 1,
					ancestors,
					budget
				);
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
			if (budget.count >= MAX_TRAVERSAL_NODES) break;
			if (isForbiddenPathKey(k)) continue;
			scanFilesInValue(v, [...segments, k], uploads, existing, depth + 1, ancestors, budget);
		}
	} finally {
		ancestors.delete(value);
	}
}

function resolveUploadSourceForField<Input extends Record<string, unknown>>(
	fieldPath: string,
	option: SvexUploadOption<Input> | undefined,
	globalUpload: SvexUploadSource | undefined
): SvexUploadSource | undefined {
	if (option) {
		if (typeof option === 'function' || isConvexFunctionRef(option)) {
			return option;
		}
		const map = option as Record<string, SvexUploadSource | undefined>;
		if (Object.prototype.hasOwnProperty.call(map, fieldPath) && map[fieldPath]) {
			return map[fieldPath];
		}
		const root = fieldPath.split('.')[0];
		if (root && Object.prototype.hasOwnProperty.call(map, root) && map[root]) {
			return map[root];
		}
	}
	return globalUpload;
}

function issueMatchesField(issuePath: string, fieldName: string): boolean {
	return issuePath === fieldName || issuePath.startsWith(`${fieldName}.`);
}

function lookupIssueMessage(
	issues: ReadonlyArray<SvexIssue>,
	fieldName: string
): string | undefined {
	const exact = issues.find((i) => i.path === fieldName);
	if (exact) {
		return exact.message;
	}
	// Para arrays de archivos/elementos (ej. `imagenesIds.0`), muestra el primer error del array en `errors.imagenesIds`
	const prefix = `${fieldName}.`;
	const nestedIndex = issues.find(
		(i) => i.path.startsWith(prefix) && /^\d+/.test(i.path.slice(prefix.length))
	);
	return nestedIndex?.message;
}

function isServerRecordEmpty(record: Record<string, unknown>): boolean {
	return Object.keys(record).length === 0;
}

class SvexClientFailSignal extends Error {
	readonly issues: SvexIssue[];
	constructor(issues: SvexIssue[]) {
		super(issues[0]?.message ?? 'Error de validación');
		this.name = 'SvexClientFailSignal';
		this.issues = issues;
	}
}

function isSafeValidFailure(value: unknown): value is { ok: false; issues: SvexIssue[] } {
	if (!isPlainObject(value) || value.ok !== false || !Array.isArray(value.issues)) {
		return false;
	}
	for (const issue of value.issues) {
		if (!isPlainRecord(issue) || typeof issue.message !== 'string') {
			return false;
		}
		if (issue.path !== undefined && typeof issue.path !== 'string') {
			return false;
		}
	}
	return true;
}

type InternalFormOptions<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> = SvexBaseFormOptions<Input, Output, Mutation, HandlerResult> & {
	extra?: Record<string, unknown> | (() => Record<string, unknown> | undefined);
};

function createFormInstance<
	Schema extends StandardSchemaV1,
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
>(
	schema: Schema,
	mutationRef: Mutation,
	submitHandler: SvexClientSubmitHandler<Input, Output, unknown> | undefined,
	getClient: () => SvexConvexClient,
	options: InternalFormOptions<Input, Output, Mutation, HandlerResult> | undefined,
	isScopedForInstance: boolean
): SvexFormController<Input, Output, Mutation, HandlerResult> {
	const hasReactiveInitial = typeof options?.initial === 'function';

	function readInitialSnapshot(): Record<string, unknown> {
		if (!options?.initial) return {};
		const raw = typeof options.initial === 'function' ? options.initial() : options.initial;
		if (!raw || typeof raw !== 'object') return {};
		return deepCloneEditable(raw as Record<string, unknown>);
	}

	const initialSnapshot = readInitialSnapshot();
	let baseline: Record<string, unknown> = deepCloneEditable(initialSnapshot);
	let pendingServerSnapshot: Record<string, unknown> | null = null;

	const data = $state<Record<string, unknown>>(deepCloneEditable(initialSnapshot));
	let issues = $state<SvexIssue[]>([]);
	let pending = $state(false);
	let uploading = $state(false);
	let submitted = $state(false);
	let hasServerUpdate = $state(false);
	let message = $state<SvexClientMessage | null>(null);
	let result = $state<
		| (Mutation extends FunctionReference<'mutation'>
				? Awaited<FunctionReturnType<Mutation>>
				: HandlerResult)
		| undefined
	>(undefined);
	let serverError = $state<string | null>(null);
	const dirtyFields = $state<Record<string, boolean>>({});
	const touchedFields = $state<Record<string, boolean>>({});
	let globalProgress = $state<SvexUploadProgress>(createZeroProgress(0));
	const fieldProgress = $state<Record<string, SvexUploadProgress>>({});

	// Estructuras internas NO reactivas para evitar mutaciones inseguras y fugas de memoria
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const elementsByField = new Map<string, Set<FormControlElement>>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const attachmentCache = new Map<string, Attachment<HTMLElement>>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const fieldSeq = new Map<string, number>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const fieldAbortControllers = new Map<string, AbortController>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const serverErrorFields = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const objectUrls = new Map<File, string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const scopedForms = new Map<string, SvexFormController<Input, Output, Mutation, HandlerResult>>();
	const lastSyncedFileInputs = new WeakMap<HTMLInputElement, File[]>();

	let activeUploadController: AbortController | null = null;
	let globalValidationSeq = 0;
	let submitSeq = 0;
	let destroyed = false;

	function isFieldDirty(fieldName: string): boolean {
		return (
			Object.prototype.hasOwnProperty.call(dirtyFields, fieldName) &&
			Boolean(dirtyFields[fieldName])
		);
	}

	function isFieldTouched(fieldName: string): boolean {
		return (
			Object.prototype.hasOwnProperty.call(touchedFields, fieldName) &&
			Boolean(touchedFields[fieldName])
		);
	}

	function getSafeMaxTotalBytes(): number | undefined {
		const raw = options?.maxTotalBytes;
		return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined;
	}

	const dirty = $derived.by(() => {
		for (const isDirty of Object.values(dirtyFields)) {
			if (isDirty) return true;
		}
		return !areValuesEqual(data, baseline);
	});

	const valid = $derived(issues.length === 0);

	function getValidateMode(): SvexValidateMode {
		const opt = options?.validateOn;
		if (typeof opt === 'function') {
			return opt();
		}
		return opt ?? getSvexValidConfig().validateOn;
	}

	function getDebounceMs(fieldName?: string): number {
		if (
			fieldName &&
			options?.debounceByField &&
			Object.prototype.hasOwnProperty.call(options.debounceByField, fieldName)
		) {
			const custom = (options.debounceByField as Record<string, number | undefined>)[fieldName];
			if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) {
				return custom;
			}
		}
		const opt = options?.debounce;
		const resolved = typeof opt === 'function' ? opt() : (opt ?? getSvexValidConfig().debounce);
		return typeof resolved === 'number' && Number.isFinite(resolved) && resolved >= 0
			? resolved
			: 300;
	}

	function abortFieldValidator(fieldName: string): void {
		const ctrl = fieldAbortControllers.get(fieldName);
		if (ctrl) {
			ctrl.abort();
			fieldAbortControllers.delete(fieldName);
		}
	}

	function abortAllFieldValidators(): void {
		for (const ctrl of fieldAbortControllers.values()) {
			ctrl.abort();
		}
		fieldAbortControllers.clear();
	}

	function getFieldValidator(fieldName: string) {
		if (
			!options?.fieldValidators ||
			!Object.prototype.hasOwnProperty.call(options.fieldValidators, fieldName)
		) {
			return undefined;
		}
		return (
			options.fieldValidators as Record<
				string,
				| ((
						val: unknown,
						ctx: { signal: AbortSignal; data: SvexEditableInput<Input> }
				  ) => Promise<string | null | undefined> | string | null | undefined)
				| undefined
			>
		)[fieldName];
	}

	function computeClientTotalFileBytes(): number {
		let total = 0;
		const ancestors = new WeakSet<object>();
		let visited = 0;
		const walk = (val: unknown, depth: number) => {
			if (
				depth > MAX_PATH_DEPTH ||
				visited >= MAX_TRAVERSAL_NODES ||
				val === null ||
				typeof val !== 'object'
			) {
				return;
			}
			if (val instanceof File) {
				total += val.size;
				return;
			}
			if (isExistingFileRef(val)) {
				if (typeof val.size === 'number' && Number.isFinite(val.size) && val.size > 0) {
					total += val.size;
				}
				return;
			}
			if (ancestors.has(val)) return;
			if (Array.isArray(val)) {
				visited++;
				ancestors.add(val);
				try {
					for (const item of val) {
						if (visited >= MAX_TRAVERSAL_NODES) break;
						walk(item, depth + 1);
					}
				} finally {
					ancestors.delete(val);
				}
				return;
			}
			if (isPlainObject(val)) {
				visited++;
				ancestors.add(val);
				try {
					for (const v of Object.values(val)) {
						if (visited >= MAX_TRAVERSAL_NODES) break;
						walk(v, depth + 1);
					}
				} finally {
					ancestors.delete(val);
				}
			}
		};
		walk(data, 0);
		return total;
	}

	function getAutoFocusOnError(): boolean {
		return options?.autoFocusOnError ?? getSvexValidConfig().autoFocusOnError;
	}

	function getDefaultResetOnSuccess(): boolean {
		if (options?.resetOnSuccess !== undefined) {
			return options.resetOnSuccess;
		}
		return !hasReactiveInitial && !isScopedForInstance;
	}

	function clearFieldTimer(fieldName: string): void {
		const timer = debounceTimers.get(fieldName);
		if (timer !== undefined) {
			clearTimeout(timer);
			debounceTimers.delete(fieldName);
		}
	}

	function clearAllTimers(): void {
		for (const timer of debounceTimers.values()) {
			clearTimeout(timer);
		}
		debounceTimers.clear();
	}

	function getOrCreateObjectUrl(file: File): string | null {
		if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
			return null;
		}
		let url = objectUrls.get(file);
		if (!url) {
			url = URL.createObjectURL(file);
			objectUrls.set(file, url);
		}
		return url;
	}

	function collectActiveFiles(
		value: unknown,
		out: Set<File>,
		depth = 0,
		ancestors: WeakSet<object> = new WeakSet(),
		budget: { count: number } = { count: 0 }
	): void {
		if (
			depth > MAX_PATH_DEPTH ||
			budget.count >= MAX_TRAVERSAL_NODES ||
			value === null ||
			typeof value !== 'object'
		) {
			return;
		}
		if (value instanceof File) {
			out.add(value);
			return;
		}
		if (ancestors.has(value)) return;
		if (Array.isArray(value)) {
			budget.count++;
			ancestors.add(value);
			try {
				for (const item of value) {
					if (budget.count >= MAX_TRAVERSAL_NODES) break;
					collectActiveFiles(item, out, depth + 1, ancestors, budget);
				}
			} finally {
				ancestors.delete(value);
			}
			return;
		}
		if (isPlainObject(value) && !isExistingFileRef(value)) {
			budget.count++;
			ancestors.add(value);
			try {
				for (const v of Object.values(value)) {
					if (budget.count >= MAX_TRAVERSAL_NODES) break;
					collectActiveFiles(v, out, depth + 1, ancestors, budget);
				}
			} finally {
				ancestors.delete(value);
			}
		}
	}

	function revokeUnusedObjectUrls(): void {
		if (
			objectUrls.size === 0 ||
			typeof URL === 'undefined' ||
			typeof URL.revokeObjectURL !== 'function'
		) {
			return;
		}
		const active = new Set<File>();
		collectActiveFiles(data, active);
		for (const [file, url] of objectUrls.entries()) {
			if (!active.has(file)) {
				URL.revokeObjectURL(url);
				objectUrls.delete(file);
			}
		}
	}

	function revokeAllObjectUrls(): void {
		if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
			for (const url of objectUrls.values()) {
				URL.revokeObjectURL(url);
			}
		}
		objectUrls.clear();
	}

	function getDataValue(fieldPath: string): unknown {
		const segments = parseDotPath(fieldPath);
		if (segments.length === 0) return undefined;
		return getByPath(data, segments);
	}

	function setDataValue(fieldPath: string, value: unknown): void {
		const segments = parseDotPath(fieldPath);
		if (segments.length === 0) return;
		if (segments.length === 1) {
			data[String(segments[0])] = value;
		} else {
			setByPath(data, segments, value);
		}
	}

	function replaceDataContents(nextRecord: Record<string, unknown>): void {
		const nextKeys = new Set(Object.keys(nextRecord).filter((k) => !isForbiddenPathKey(k)));
		for (const existingKey of Object.keys(data)) {
			if (!nextKeys.has(existingKey)) {
				delete data[existingKey];
			}
		}
		for (const [k, v] of Object.entries(nextRecord)) {
			if (isForbiddenPathKey(k)) continue;
			data[k] = deepCloneEditable(v);
		}
	}

	function filesArrayEqual(a: ReadonlyArray<File> | undefined, b: ReadonlyArray<File>): boolean {
		if (!a || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (a[i] !== b[i]) return false;
		}
		return true;
	}

	function mergeFileControlValue(
		fieldName: string,
		target: FormControlElement,
		readVal: unknown
	): unknown {
		if (isFileInput(target) && target.multiple && Array.isArray(readVal)) {
			const current = getDataValue(fieldName);
			if (Array.isArray(current)) {
				const existingRefs: unknown[] = (current as unknown[]).filter(
					(item) => isExistingFileRef(item) || (typeof item === 'string' && item.length > 0)
				);
				if (existingRefs.length > 0) {
					return [...existingRefs, ...(readVal as unknown[])];
				}
			}
		}
		return readVal;
	}

	function flushPendingFileInputs(): void {
		for (const [fieldName, controls] of elementsByField.entries()) {
			for (const el of controls) {
				if (!el.isConnected || !isFileInput(el)) continue;
				const domFiles = el.files ? Array.from(el.files) : [];
				const prev = lastSyncedFileInputs.get(el);
				if (!filesArrayEqual(prev, domFiles)) {
					lastSyncedFileInputs.set(el, domFiles);
					const nextVal = mergeFileControlValue(fieldName, el, readControlValue(el, controls));
					setDataValue(fieldName, nextVal);
					dirtyFields[fieldName] = true;
					revokeUnusedObjectUrls();
				}
			}
		}
	}

	function syncAllMountedControls(skipActiveNumber = false): void {
		for (const [fieldName, controls] of elementsByField.entries()) {
			const val = getDataValue(fieldName);
			for (const el of controls) {
				if (el.isConnected) {
					syncControlValue(el, val, controls, { skipActiveNumber });
					if (isFileInput(el)) {
						lastSyncedFileInputs.set(el, el.files ? Array.from(el.files) : []);
					}
				}
			}
		}
	}

	function replaceIssuesForFields(
		targetFields: ReadonlyArray<string>,
		allValidatedIssues: ReadonlyArray<SvexIssue>
	): void {
		const remaining = issues.filter(
			(existing) => !targetFields.some((f) => issueMatchesField(existing.path, f))
		);
		const incoming = allValidatedIssues.filter((issue) =>
			targetFields.some((f) => issueMatchesField(issue.path, f))
		);
		issues = [...remaining, ...incoming];
	}

	function buildCurrentValidationInput(): unknown {
		const snapshot = buildValidationSnapshot(data);
		if (isPlainRecord(snapshot)) {
			// Para controles montados que aún no tienen clave en `data`, incluir su valor DOM actual
			// (ej. '' en text, undefined en number, [] en file multiple) para que Valibot/Zod ejecuten
			// el mensaje del campo en lugar de "Invalid key: Expected ...".
			for (const [fieldName, controls] of elementsByField.entries()) {
				const segments = parseDotPath(fieldName);
				if (segments.length === 0) continue;
				if (getByPath(snapshot, segments) !== undefined) continue;
				if (
					segments.length === 1 &&
					Object.prototype.hasOwnProperty.call(snapshot, String(segments[0]))
				) {
					continue;
				}
				const firstControl = controls.values().next().value;
				if (!firstControl || !firstControl.isConnected) continue;
				setByPath(snapshot, segments, readControlValue(firstControl, controls));
			}
		}
		return snapshot;
	}

	async function validateSingleField(
		fieldName: string,
		onlyClearIfValid = false
	): Promise<boolean> {
		const nextSeq = (fieldSeq.get(fieldName) ?? 0) + 1;
		fieldSeq.set(fieldName, nextSeq);
		abortFieldValidator(fieldName);

		const snapshot = buildCurrentValidationInput();
		const { validation } = await validateSchemaForClient(schema, snapshot, deepCloneEditable(data));

		// Descarta respuesta obsoleta (protección contra race conditions)
		if (fieldSeq.get(fieldName) !== nextSeq) {
			return false;
		}

		const nextIssues = validation.issues ? extractStandardIssues(validation.issues) : [];
		const fieldErrors = nextIssues.filter((issue) => issueMatchesField(issue.path, fieldName));

		// Si el schema pasó para este campo y existe validador async/custom con AbortSignal, ejecutarlo
		const customValidator = getFieldValidator(fieldName);
		if (fieldErrors.length === 0 && customValidator && !onlyClearIfValid) {
			const controller = new AbortController();
			fieldAbortControllers.set(fieldName, controller);
			try {
				const fieldVal = getByPath(snapshot, parseDotPath(fieldName));
				const customMsg = await customValidator(fieldVal, {
					signal: controller.signal,
					data: data as SvexEditableInput<Input>
				});
				if (controller.signal.aborted || fieldSeq.get(fieldName) !== nextSeq) {
					return false;
				}
				if (typeof customMsg === 'string' && customMsg.length > 0) {
					replaceIssuesForFields([fieldName], [{ path: fieldName, message: customMsg }]);
					return false;
				}
			} catch (err) {
				if (controller.signal.aborted || fieldSeq.get(fieldName) !== nextSeq) {
					return false;
				}
				const msg = err instanceof Error ? err.message : 'Error al validar campo';
				replaceIssuesForFields([fieldName], [{ path: fieldName, message: msg }]);
				return false;
			} finally {
				if (fieldAbortControllers.get(fieldName) === controller) {
					fieldAbortControllers.delete(fieldName);
				}
			}
		}

		const hadFormError = lookupIssueMessage(issues, '$form') !== undefined;
		const shouldSyncFormRoot =
			!serverErrorFields.has('$form') &&
			(submitted || hadFormError || getValidateMode() === 'eager');

		if (onlyClearIfValid) {
			if (fieldErrors.length === 0) {
				replaceIssuesForFields([fieldName], []);
			}
			if (shouldSyncFormRoot && !nextIssues.some((i) => i.path === '$form')) {
				replaceIssuesForFields(['$form'], []);
				syncMaxTotalBytesIssue();
			}
			return fieldErrors.length === 0;
		}

		if (shouldSyncFormRoot) {
			replaceIssuesForFields([fieldName, '$form'], nextIssues);
			syncMaxTotalBytesIssue();
		} else {
			replaceIssuesForFields([fieldName], nextIssues);
		}
		return fieldErrors.length === 0;
	}

	function getMaxTotalBytesMessage(): string {
		return (
			options?.maxTotalBytesMessage ??
			`El tamaño total de los archivos excede el límite permitido (${options?.maxTotalBytes ?? 0} bytes)`
		);
	}

	function syncMaxTotalBytesIssue(): void {
		const maxBytes = getSafeMaxTotalBytes();
		if (maxBytes === undefined) return;
		const msg = getMaxTotalBytesMessage();
		const totalBytes = computeClientTotalFileBytes();
		const rest = issues.filter((i) => !(i.path === '$form' && i.message === msg));
		if (totalBytes > maxBytes) {
			issues = [...rest, { path: '$form', message: msg }];
		} else if (rest.length !== issues.length) {
			issues = rest;
		}
	}

	function scheduleFieldValidation(fieldName: string, kind: 'file' | 'discrete' | 'text'): void {
		clearFieldTimer(fieldName);

		// Sin debounce en archivos: siempre valida inmediatamente (incluso fuera de <form>)
		if (kind === 'file') {
			void validateSingleField(fieldName, false).then(() => {
				syncMaxTotalBytesIssue();
			});
			return;
		}

		const mode = getValidateMode();
		const hadError = lookupIssueMessage(issues, fieldName) !== undefined;
		const isTouched = isFieldTouched(fieldName);

		if (mode === 'submit' || mode === 'blur') {
			if (hadError) {
				void validateSingleField(fieldName, true);
			}
			return;
		}

		// Controles discretos (<select>, checkbox, radio): un 'change' ya es una selección completa,
		// así que en 'live' y 'auto' valida al instante sin retraso de debounce de escritura.
		if (kind === 'discrete') {
			touchedFields[fieldName] = true;
			void validateSingleField(fieldName, false);
			return;
		}

		if (mode === 'auto' && !isTouched && !hadError && !submitted) {
			return;
		}

		// Modos 'live', 'eager' o 'auto' activado en campos de texto/número:
		// en 'eager' o debounce 0 valida directo en 0 ms; con debounce > 0 limpia al instante al corregir
		const delay = mode === 'eager' ? 0 : Math.max(0, getDebounceMs(fieldName));
		if (delay === 0) {
			void validateSingleField(fieldName, false);
			return;
		}

		const hasCustomValidator = getFieldValidator(fieldName) !== undefined;
		if (hadError) {
			void validateSingleField(fieldName, true).then((becameValid) => {
				if (!becameValid || hasCustomValidator) {
					clearFieldTimer(fieldName);
					const timer = setTimeout(() => {
						debounceTimers.delete(fieldName);
						void validateSingleField(fieldName, false);
					}, delay);
					debounceTimers.set(fieldName, timer);
				}
			});
			return;
		}

		const timer = setTimeout(() => {
			debounceTimers.delete(fieldName);
			void validateSingleField(fieldName, false);
		}, delay);
		debounceTimers.set(fieldName, timer);
	}

	function handleFieldBlur(fieldName: string): void {
		touchedFields[fieldName] = true;
		clearFieldTimer(fieldName);

		// No sobrescribir un error proveniente del servidor (svexFail) si el usuario aún no editó el campo
		if (serverErrorFields.has(fieldName)) {
			return;
		}

		const mode = getValidateMode();
		if (mode === 'submit') {
			return;
		}
		if (mode === 'auto' && !isFieldDirty(fieldName) && !submitted) {
			return;
		}
		void validateSingleField(fieldName, false);
	}

	let lastDetectedStringExisting: ExistingStorageEntry[] = [];

	async function runEagerValidation(): Promise<void> {
		flushPendingFileInputs();
		const seq = ++globalValidationSeq;
		const snapshot = buildCurrentValidationInput();
		const { validation } = await validateSchemaForClient(schema, snapshot, deepCloneEditable(data));
		if (seq !== globalValidationSeq) return;
		const collected = validation.issues ? extractStandardIssues(validation.issues) : [];
		const maxBytes = getSafeMaxTotalBytes();
		if (maxBytes !== undefined && computeClientTotalFileBytes() > maxBytes) {
			collected.push({
				path: '$form',
				message: getMaxTotalBytesMessage()
			});
		}
		issues = collected;
	}

	async function validate(
		fields?: ReadonlyArray<SvexFieldPaths<Input>>
	): Promise<SvexValidateResult<Output>> {
		flushPendingFileInputs();

		if (fields && fields.length > 0) {
			const targetList = fields.map(String);
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const expectedSeq = new Map<string, number>();
			for (const f of targetList) {
				clearFieldTimer(f);
				abortFieldValidator(f);
				serverErrorFields.delete(f);
				const nextSeq = (fieldSeq.get(f) ?? 0) + 1;
				fieldSeq.set(f, nextSeq);
				expectedSeq.set(f, nextSeq);
			}
			const snapshot = buildCurrentValidationInput();
			const { validation } = await validateSchemaForClient(
				schema,
				snapshot,
				deepCloneEditable(data)
			);
			const allIssues = validation.issues ? extractStandardIssues(validation.issues) : [];
			const matched = allIssues.filter((issue) =>
				targetList.some((f) => issueMatchesField(issue.path, f))
			);

			// Ejecutar también fieldValidators asíncronos en validación parcial (p. ej. controles sin <form> o wizards)
			await Promise.all(
				targetList.map(async (f) => {
					const customValidator = getFieldValidator(f);
					if (!customValidator) return;
					if (matched.some((issue) => issueMatchesField(issue.path, f))) return;
					if (fieldSeq.get(f) !== expectedSeq.get(f)) return;

					const controller = new AbortController();
					fieldAbortControllers.set(f, controller);
					try {
						const fieldVal = getByPath(snapshot, parseDotPath(f));
						const customMsg = await customValidator(fieldVal, {
							signal: controller.signal,
							data: data as SvexEditableInput<Input>
						});
						if (
							!controller.signal.aborted &&
							fieldSeq.get(f) === expectedSeq.get(f) &&
							typeof customMsg === 'string' &&
							customMsg.length > 0
						) {
							matched.push({ path: f, message: customMsg });
						}
					} catch (err) {
						if (!controller.signal.aborted && fieldSeq.get(f) === expectedSeq.get(f)) {
							matched.push({
								path: f,
								message: err instanceof Error ? err.message : 'Error al validar campo'
							});
						}
					} finally {
						if (fieldAbortControllers.get(f) === controller) {
							fieldAbortControllers.delete(f);
						}
					}
				})
			);

			const stillFresh = targetList.filter((f) => fieldSeq.get(f) === expectedSeq.get(f));
			if (stillFresh.length > 0) {
				replaceIssuesForFields(stillFresh, matched);
			}
			if (matched.length > 0) {
				return { ok: false, issues: matched };
			}
			return {
				ok: true,
				data: (validation.issues ? snapshot : validation.value) as Output
			};
		}

		clearAllTimers();
		abortAllFieldValidators();
		serverErrorFields.clear();
		submitted = true;
		const seq = ++globalValidationSeq;
		const snapshot = buildCurrentValidationInput();
		const { validation, detectedStringExisting } = await validateSchemaForClient(
			schema,
			snapshot,
			deepCloneEditable(data)
		);
		if (seq !== globalValidationSeq) {
			return { ok: false, issues: [...issues] };
		}
		lastDetectedStringExisting = detectedStringExisting;

		const collectedIssues = validation.issues ? extractStandardIssues(validation.issues) : [];

		// Validar presupuesto total de archivos en cliente ANTES de iniciar subidas
		const maxBytes = getSafeMaxTotalBytes();
		if (maxBytes !== undefined) {
			const totalBytes = computeClientTotalFileBytes();
			if (totalBytes > maxBytes) {
				collectedIssues.push({
					path: '$form',
					message: getMaxTotalBytesMessage()
				});
			}
		}

		// Ejecutar validadores asíncronos por campo (para campos que pasaron el schema base)
		if (options?.fieldValidators) {
			const validatorEntries = Object.entries(options.fieldValidators);
			await Promise.all(
				validatorEntries.map(async ([fieldName, fn]) => {
					if (!fn) return;
					if (collectedIssues.some((i) => issueMatchesField(i.path, fieldName))) return;
					const controller = new AbortController();
					fieldAbortControllers.set(fieldName, controller);
					try {
						const fieldVal = getByPath(snapshot, parseDotPath(fieldName));
						const customMsg = await (
							fn as (
								v: unknown,
								ctx: { signal: AbortSignal; data: SvexEditableInput<Input> }
							) => Promise<string | null | undefined> | string | null | undefined
						)(fieldVal, {
							signal: controller.signal,
							data: data as SvexEditableInput<Input>
						});
						if (
							!controller.signal.aborted &&
							seq === globalValidationSeq &&
							typeof customMsg === 'string' &&
							customMsg.length > 0
						) {
							collectedIssues.push({ path: fieldName, message: customMsg });
						}
					} catch (err) {
						if (!controller.signal.aborted && seq === globalValidationSeq) {
							collectedIssues.push({
								path: fieldName,
								message: err instanceof Error ? err.message : 'Error al validar campo'
							});
						}
					} finally {
						if (fieldAbortControllers.get(fieldName) === controller) {
							fieldAbortControllers.delete(fieldName);
						}
					}
				})
			);
		}

		if (seq !== globalValidationSeq) {
			return { ok: false, issues: [...issues] };
		}

		if (collectedIssues.length > 0 || validation.issues) {
			issues = collectedIssues;
			return { ok: false, issues: collectedIssues };
		}

		issues = [];
		return { ok: true, data: validation.value as Output };
	}

	function resetInternal(
		nextValues: Partial<SvexEditableInput<Input>> | undefined,
		preserveMessage: boolean
	): void {
		submitSeq++;
		globalValidationSeq++;
		clearAllTimers();
		abortAllFieldValidators();
		abortUpload();
		pending = false;
		uploading = false;

		const nextBase = nextValues
			? deepCloneEditable(nextValues as Record<string, unknown>)
			: deepCloneEditable(baseline);

		if (nextValues) {
			baseline = deepCloneEditable(nextBase);
		}

		replaceDataContents(nextBase);
		lastDetectedStringExisting = [];
		issues = [];
		serverErrorFields.clear();
		submitted = false;
		hasServerUpdate = false;
		pendingServerSnapshot = null;
		serverError = null;
		if (!preserveMessage) {
			message = null;
		}
		globalProgress = createZeroProgress(0);
		for (const k of Object.keys(dirtyFields)) delete dirtyFields[k];
		for (const k of Object.keys(touchedFields)) delete touchedFields[k];
		for (const k of Object.keys(fieldProgress)) delete fieldProgress[k];
		revokeUnusedObjectUrls();
		syncAllMountedControls(false);
		if (getValidateMode() === 'eager') {
			void runEagerValidation();
		}
	}

	function reset(nextValues?: Partial<SvexEditableInput<Input>>): void {
		resetInternal(nextValues, false);
	}

	function keep(): void {
		baseline = deepCloneEditable(data);
		for (const k of Object.keys(dirtyFields)) delete dirtyFields[k];
		hasServerUpdate = false;
		pendingServerSnapshot = null;
	}

	function load(record: Partial<SvexEditableInput<Input>>): void {
		reset(record);
	}

	function syncServerData(): void {
		const latest = pendingServerSnapshot ?? readInitialSnapshot();
		pendingServerSnapshot = null;
		hasServerUpdate = false;
		load(latest as Partial<SvexEditableInput<Input>>);
	}

	function setError(field: SvexFieldPaths<Input> | '$form' | (string & {}), msg: string): void {
		const path = String(field);
		if (path !== '$form' && parseDotPath(path).length === 0) {
			return;
		}
		const rest = issues.filter((i) => i.path !== path);
		issues = [...rest, { path, message: msg }];
		serverErrorFields.add(path);
	}

	function applyIssues(
		rawIssues: ReadonlyArray<SvexIssue>,
		setOpts?: SvexSetIssuesOptions
	): SvexIssue[] {
		const sanitized = sanitizeIssueList(rawIssues, DEFAULT_MAX_ISSUES);
		if (sanitized.length === 0) {
			issues = [];
			serverErrorFields.clear();
			return [];
		}
		issues = sanitized;
		serverErrorFields.clear();
		for (const issue of sanitized) {
			serverErrorFields.add(issue.path);
		}
		const shouldFocus = setOpts?.focus ?? getAutoFocusOnError();
		if (shouldFocus) {
			focusFirstInvalidControl(elementsByField, sanitized);
		}
		return sanitized;
	}

	function setIssues(nextIssues: ReadonlyArray<SvexIssue>, setOpts?: SvexSetIssuesOptions): void {
		applyIssues(nextIssues, setOpts);
	}

	function clearErrors(field?: SvexFieldPaths<Input> | '$form' | (string & {})): void {
		if (!field) {
			issues = [];
			serverErrorFields.clear();
			return;
		}
		const path = String(field);
		if (path !== '$form' && parseDotPath(path).length === 0) {
			return;
		}
		serverErrorFields.delete(path);
		issues = issues.filter((i) => !issueMatchesField(i.path, path));
	}

	function abortUpload(): void {
		if (activeUploadController) {
			activeUploadController.abort();
		}
	}

	function progress(field?: SvexFieldPaths<Input>): SvexUploadProgress {
		if (!field) {
			return globalProgress;
		}
		const key = String(field);
		return Object.prototype.hasOwnProperty.call(fieldProgress, key)
			? fieldProgress[key]
			: createZeroProgress(0);
	}

	function buildFileItems(fieldPath: string): SvexFileItem[] {
		const rawVal = getDataValue(fieldPath);
		const items: SvexFileItem[] = [];

		const makeRemover = (targetIndex: number | null) => () => {
			if (targetIndex === null) {
				setDataValue(fieldPath, undefined);
			} else {
				const current = getDataValue(fieldPath);
				if (Array.isArray(current)) {
					const next = current.filter((_, idx) => idx !== targetIndex);
					setDataValue(fieldPath, next);
				}
			}
			dirtyFields[fieldPath] = true;
			revokeUnusedObjectUrls();
			const controls = elementsByField.get(fieldPath);
			if (controls) {
				const updated = getDataValue(fieldPath);
				for (const el of controls) {
					if (el.isConnected) {
						syncControlValue(el, updated, controls);
						if (isFileInput(el)) {
							lastSyncedFileInputs.set(el, el.files ? Array.from(el.files) : []);
						}
					}
				}
			}
			void validateSingleField(fieldPath, false).then(() => {
				syncMaxTotalBytesIssue();
			});
		};

		const pushEntry = (entry: unknown, index: number | null) => {
			if (entry instanceof File) {
				// Solo previsualizar imágenes raster seguras (jamás generar blob: URL para image/svg+xml)
				const isPreviewable = isSafeInlineImageMime(entry.type);
				items.push({
					key: `file:${entry.name}:${entry.size}:${entry.lastModified}:${index ?? 0}`,
					name: entry.name,
					size: entry.size,
					type: entry.type,
					previewUrl: isPreviewable ? getOrCreateObjectUrl(entry) : null,
					isNew: true,
					file: entry,
					remove: makeRemover(index)
				});
			} else if (isExistingFileRef(entry)) {
				const isSafeType = !entry.type || !isDangerousWebMime(entry.type);
				items.push({
					key: `storage:${entry.storageId}:${index ?? 0}`,
					name: entry.name ?? entry.storageId,
					size: entry.size ?? 0,
					type: entry.type ?? '',
					previewUrl: isSafeType && isSafePreviewUrl(entry.url) ? entry.url : null,
					isNew: false,
					storageId: entry.storageId,
					remove: makeRemover(index)
				});
			} else if (typeof entry === 'string' && entry.length > 0) {
				items.push({
					key: `storage:${entry}:${index ?? 0}`,
					name: entry,
					size: 0,
					type: '',
					previewUrl: /^https?:\/\//i.test(entry) && isSafePreviewUrl(entry) ? entry : null,
					isNew: false,
					storageId: entry,
					remove: makeRemover(index)
				});
			}
		};

		if (Array.isArray(rawVal)) {
			for (let i = 0; i < rawVal.length; i++) {
				pushEntry(rawVal[i], i);
			}
		} else if (rawVal !== undefined && rawVal !== null) {
			pushEntry(rawVal, null);
		}

		return items;
	}

	function files(field: SvexFieldPaths<Input>): SvexFileItem[] {
		return buildFileItems(String(field));
	}

	function preview(field: SvexFieldPaths<Input>): string | null {
		const list = buildFileItems(String(field));
		return list[0]?.previewUrl ?? null;
	}

	function emitMessage(msg: SvexClientMessage): void {
		message = msg;
		const globalCfg = getSvexValidConfig();
		options?.onMessage?.(msg);
		globalCfg.onMessage?.(msg);
	}

	function emitError(formErr: SvexFormError, submitCtx: SvexSubmitContext<Input>): void {
		const globalCfg = getSvexValidConfig();
		options?.onError?.(formErr, submitCtx);
		globalCfg.onError?.(formErr, submitCtx);
	}

	async function submit(
		overrideValues?: Partial<SvexEditableInput<Input>>
	): Promise<SvexSubmitResult<Output, Mutation, HandlerResult>> {
		if (destroyed) {
			return {
				ok: false,
				error: {
					type: 'server',
					message: 'Formulario destruido',
					data: undefined,
					raw: undefined
				}
			};
		}
		// Guardia contra doble envío concurrente
		if (pending) {
			return {
				ok: false,
				error: {
					type: 'server',
					message: 'Envío en progreso',
					data: undefined,
					raw: undefined
				}
			};
		}

		const mySeq = ++submitSeq;
		const isStale = () => mySeq !== submitSeq || destroyed;
		const staleResult = (): SvexSubmitResult<Output, Mutation, HandlerResult> => ({
			ok: false,
			error: {
				type: 'server',
				message: 'Envío cancelado',
				data: undefined,
				raw: undefined
			}
		});

		if (overrideValues) {
			for (const [k, v] of Object.entries(overrideValues as Record<string, unknown>)) {
				if (isForbiddenPathKey(k)) continue;
				data[k] = v;
				dirtyFields[k] = true;
			}
		}

		// Garantiza sincronizar <input type="file" onchange={() => form.submit()} /> aunque el onchange del usuario corra antes
		flushPendingFileInputs();

		clearAllTimers();
		submitted = true;
		serverError = null;
		message = null;
		pending = true;

		let actionTakenByCallback = false;
		let validationFailureIssues: SvexIssue[] | null = null;
		let validationFailureFocusHandled = false;
		const makeSubmitContext = (
			msg: SvexClientMessage | null,
			trackValidationFailure = false
		): SvexSubmitContext<Input> => ({
			reset(nextValues) {
				actionTakenByCallback = true;
				reset(nextValues);
			},
			keep() {
				actionTakenByCallback = true;
				keep();
			},
			load(record) {
				actionTakenByCallback = true;
				load(record);
			},
			setError(fieldPath, errMsg) {
				setError(fieldPath, errMsg);
				if (trackValidationFailure && issues.length > 0) {
					validationFailureIssues = [...issues];
					validationFailureFocusHandled = false;
				}
			},
			setIssues(nextIssues, setOpts) {
				const applied = applyIssues(nextIssues, setOpts);
				if (trackValidationFailure) {
					if (applied.length > 0) {
						validationFailureIssues = applied;
						validationFailureFocusHandled = true;
					} else {
						validationFailureIssues = null;
					}
				}
			},
			clearErrors(fieldPath) {
				clearErrors(fieldPath);
				if (trackValidationFailure && issues.length === 0) {
					validationFailureIssues = null;
				}
			},
			fail(first: SvexFailInput, second?: string): never {
				throw new SvexClientFailSignal(normalizeFailInput(first, second, DEFAULT_MAX_ISSUES));
			},
			message: msg
		});

		const failWithServerValidation = (
			rawIssues: ReadonlyArray<SvexIssue>,
			allowFocus = true
		): SvexSubmitResult<Output, Mutation, HandlerResult> => {
			const sanitized = applyIssues(rawIssues, {
				focus: allowFocus ? getAutoFocusOnError() : false
			});
			const finalIssues =
				sanitized.length > 0 ? sanitized : [{ path: '$form', message: 'Error de validación' }];
			if (sanitized.length === 0) {
				issues = finalIssues;
				serverErrorFields.clear();
				serverErrorFields.add('$form');
			}
			const formErr: SvexFormError = {
				type: 'validation',
				source: 'server',
				issues: finalIssues,
				message: finalIssues[0]?.message ?? 'Error de validación'
			};
			emitError(formErr, makeSubmitContext(null));
			return { ok: false, error: formErr };
		};

		const uploadedStorageIds: string[] = [];

		try {
			// 1. Validación completa en cliente ANTES de pedir URLs de subida o llamar a Convex
			const validation = await validate();
			if (isStale()) return staleResult();
			if (!validation.ok) {
				if (getAutoFocusOnError()) {
					focusFirstInvalidControl(elementsByField, validation.issues);
				}
				const formErr: SvexFormError = {
					type: 'validation',
					source: 'client',
					issues: validation.issues,
					message: validation.issues[0]?.message ?? 'Revisa los campos del formulario'
				};
				emitError(formErr, makeSubmitContext(null));
				return { ok: false, error: formErr };
			}

			// 2. Sin mutation (validación pura en cliente o handler async hacia SvelteKit +server.ts / API externa)
			if (!mutationRef) {
				const output = validation.data;

				if (submitHandler) {
					let rawHandlerResult: unknown;
					try {
						const handlerCtx = makeSubmitContext(null, true);
						rawHandlerResult = await submitHandler(output, handlerCtx);
					} catch (err) {
						if (err instanceof SvexClientFailSignal) {
							if (isStale()) return staleResult();
							return failWithServerValidation(err.issues);
						}
						throw err;
					}
					if (isStale()) return staleResult();

					if (isSvexValidationError(rawHandlerResult)) {
						return failWithServerValidation(rawHandlerResult.issues);
					}
					if (isSafeValidFailure(rawHandlerResult)) {
						return failWithServerValidation(rawHandlerResult.issues);
					}
					const trackedIssues = validationFailureIssues as SvexIssue[] | null;
					if (trackedIssues && trackedIssues.length > 0) {
						return failWithServerValidation(trackedIssues, !validationFailureFocusHandled);
					}

					type ClientDataReturn =
						Mutation extends FunctionReference<'mutation'>
							? Awaited<FunctionReturnType<Mutation>>
							: HandlerResult;
					const typedHandlerResult = rawHandlerResult as ClientDataReturn;
					result = typedHandlerResult;

					let clientMsg: SvexClientMessage | null = null;
					if (isSvexMessage(rawHandlerResult)) {
						clientMsg = {
							type: rawHandlerResult.type,
							text: rawHandlerResult.text,
							data: rawHandlerResult.data,
							meta: rawHandlerResult.meta
						};
						emitMessage(clientMsg);
					}

					const submitCtx = makeSubmitContext(clientMsg);
					try {
						await (
							options?.onSuccess as
								| ((r: ClientDataReturn, c: SvexSubmitContext<Input>) => void | Promise<void>)
								| undefined
						)?.(typedHandlerResult, submitCtx);
						await getSvexValidConfig().onSuccess?.(typedHandlerResult, submitCtx);
					} catch {
						// El handler de envío ya finalizó con éxito; aislar errores del callback UI posterior
					}
					if (isStale()) return staleResult();

					if (!actionTakenByCallback && getDefaultResetOnSuccess()) {
						resetInternal(undefined, true);
					}
					return {
						ok: true,
						data: typedHandlerResult,
						message: clientMsg
					};
				}

				const clientCtx = makeSubmitContext(null, true);
				try {
					await (
						options?.onSuccess as
							((d: Output, c: SvexSubmitContext<Input>) => void | Promise<void>) | undefined
					)?.(output, clientCtx);
					await getSvexValidConfig().onSuccess?.(output, clientCtx);
				} catch (err) {
					if (err instanceof SvexClientFailSignal) {
						if (isStale()) return staleResult();
						return failWithServerValidation(err.issues);
					}
					throw err;
				}
				if (isStale()) return staleResult();

				const trackedIssues = validationFailureIssues as SvexIssue[] | null;
				if (trackedIssues && trackedIssues.length > 0) {
					return failWithServerValidation(trackedIssues, !validationFailureFocusHandled);
				}

				result = output as typeof result;
				if (!actionTakenByCallback && getDefaultResetOnSuccess()) {
					resetInternal(undefined, true);
				}
				return {
					ok: true,
					data: output as Mutation extends FunctionReference<'mutation'>
						? Awaited<FunctionReturnType<Mutation>>
						: HandlerResult,
					message: null
				};
			}

			// 3. Preparar payload: detectar archivos nuevos (File) y existentes (SvexExistingFile)
			// presentes realmente en `validatedPayload` (evita subir campos desconocidos eliminados por el schema)
			const rawDataSnapshot = deepCloneEditable(data);
			const validatedPayload = cloneContainerValue(
				validation.data as unknown as Record<string, unknown>
			);
			const rawPendingUploads: PendingUploadEntry[] = [];
			const rawExistingFiles: ExistingStorageEntry[] = [];
			scanFilesInValue(rawDataSnapshot, [], rawPendingUploads, rawExistingFiles);
			for (const extraExisting of lastDetectedStringExisting) {
				if (getByPath(rawDataSnapshot, extraExisting.segments) === extraExisting.storageId) {
					rawExistingFiles.push(extraExisting);
				}
			}

			const pendingUploads = rawPendingUploads.filter(
				(u) => getByPath(validatedPayload, u.segments) instanceof File
			);
			const existingFiles = rawExistingFiles.filter(
				(ex) => getByPath(validatedPayload, ex.segments) instanceof File
			);

			// Restaurar storageIds de archivos existentes que no cambiaron
			for (const ex of existingFiles) {
				setByPath(validatedPayload, ex.segments, ex.storageId);
			}

			// 4. Fase de subida de archivos nuevos (con progreso % + bytes y abortUpload)
			if (pendingUploads.length > 0) {
				const globalCfg = getSvexValidConfig();
				const uploadController = new AbortController();
				activeUploadController = uploadController;
				uploading = true;

				const totalBytes = pendingUploads.reduce((sum, u) => sum + u.file.size, 0);
				const loadedPerUpload = new Array<number>(pendingUploads.length).fill(0);
				// eslint-disable-next-line svelte/prefer-svelte-reactivity
				const totalByField = new Map<string, number>();
				for (const item of pendingUploads) {
					totalByField.set(
						item.rootField,
						(totalByField.get(item.rootField) ?? 0) + item.file.size
					);
				}

				globalProgress = createZeroProgress(totalBytes);
				for (const [f, tot] of totalByField.entries()) {
					fieldProgress[f] = createZeroProgress(tot);
				}

				const refreshProgress = () => {
					if (isStale()) return;
					let globalLoaded = 0;
					// eslint-disable-next-line svelte/prefer-svelte-reactivity
					const loadedByField = new Map<string, number>();
					for (let i = 0; i < pendingUploads.length; i++) {
						const l = loadedPerUpload[i];
						globalLoaded += l;
						const rf = pendingUploads[i].rootField;
						loadedByField.set(rf, (loadedByField.get(rf) ?? 0) + l);
					}
					globalProgress = computeProgress(globalLoaded, totalBytes);
					for (const [rf, tot] of totalByField.entries()) {
						fieldProgress[rf] = computeProgress(loadedByField.get(rf) ?? 0, tot);
					}
				};

				const rawConcurrency = options?.uploadConcurrency ?? globalCfg.uploadConcurrency;
				const safeConcurrency = Number.isFinite(rawConcurrency) ? Math.floor(rawConcurrency) : 4;
				const concurrency = Math.max(1, Math.min(16, safeConcurrency, pendingUploads.length));
				const rawTimeoutMs = options?.uploadTimeoutMs ?? globalCfg.uploadTimeoutMs;
				const timeoutMs =
					typeof rawTimeoutMs === 'number' && Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0
						? Math.floor(rawTimeoutMs)
						: undefined;
				let nextIdx = 0;
				let firstUploadError: Error | null = null;

				const uploadWorker = async () => {
					while (!firstUploadError && !uploadController.signal.aborted) {
						const idx = nextIdx++;
						if (idx >= pendingUploads.length) break;

						const entry = pendingUploads[idx];
						const fieldPath = entry.segments.join('.');
						const source = resolveUploadSourceForField(
							fieldPath,
							options?.upload,
							globalCfg.upload
						);
						if (!source) {
							firstUploadError = new Error(
								`No se configuró "upload" para el campo "${entry.rootField || 'archivo'}"`
							);
							uploadController.abort();
							break;
						}

						try {
							const uploadArgs = resolveSafeArgsRecord(options?.uploadArgs, globalCfg.uploadArgs);
							const storageId = await executeUploadSource(source, entry.file, {
								getClient,
								fieldName: entry.rootField,
								signal: uploadController.signal,
								timeoutMs,
								uploadArgs,
								onProgress(p) {
									loadedPerUpload[idx] = Math.min(entry.file.size, p.loaded);
									refreshProgress();
								}
							});
							loadedPerUpload[idx] = entry.file.size;
							refreshProgress();
							setByPath(validatedPayload, entry.segments, storageId);
							uploadedStorageIds.push(storageId);
							const shouldSendFilename =
								options?.sendUploadFilename ?? globalCfg.sendUploadFilename ?? false;
							const registerUploadArgs = resolveSafeArgsRecord(
								options?.registerUploadArgs,
								globalCfg.registerUploadArgs
							);
							await registerUploadedFile(
								options?.registerUpload,
								globalCfg.registerUpload,
								storageId,
								options?.uploadPurpose,
								getClient,
								shouldSendFilename ? entry.file.name : undefined,
								registerUploadArgs
							);
							if (!uploadController.signal.aborted && !isStale() && options?.onFileUploaded) {
								await options.onFileUploaded(storageId, entry.file, entry.rootField);
							}
						} catch (err) {
							const normalized = err instanceof Error ? err : new Error('Error al subir archivo');
							if (!firstUploadError) {
								firstUploadError = normalized;
								uploadController.abort();
							}
							break;
						}
					}
				};

				try {
					await Promise.all(Array.from({ length: concurrency }, () => uploadWorker()));
					if (firstUploadError !== null) {
						const errToThrow: Error = firstUploadError;
						throw errToThrow;
					}
					if (uploadController.signal.aborted || isStale()) {
						const abortErr = new Error('Subida cancelada');
						abortErr.name = 'AbortError';
						throw abortErr;
					}
					globalProgress = computeProgress(totalBytes, totalBytes);
				} catch (err) {
					if (uploadedStorageIds.length > 0 && options?.onUploadRollback) {
						try {
							await options.onUploadRollback([...uploadedStorageIds]);
						} catch {
							// Preservar error original de subida
						}
					}
					if (isStale()) return staleResult();
					const errObj = err instanceof Error ? err : new Error('Error al subir archivo');
					serverError = errObj.message;
					const formErr: SvexFormError = {
						type: 'server',
						message: errObj.message,
						data: undefined,
						raw: err
					};
					emitError(formErr, makeSubmitContext(null));
					return { ok: false, error: formErr };
				} finally {
					if (activeUploadController === uploadController) {
						activeUploadController = null;
					}
					if (!isStale()) {
						uploading = false;
					}
				}
			}

			// 5. Fusionar `extra` (sin claves prohibidas) + aplicar `beforeSubmit` si existe
			const extraResolved = typeof options?.extra === 'function' ? options.extra() : options?.extra;
			const safeExtra: Record<string, unknown> = {};
			if (extraResolved && typeof extraResolved === 'object') {
				for (const [k, v] of Object.entries(extraResolved)) {
					if (isForbiddenPathKey(k)) continue;
					safeExtra[k] = v;
				}
			}
			let finalArgs: Record<string, unknown> = {
				...validatedPayload,
				...safeExtra
			};

			if (options?.beforeSubmit) {
				try {
					finalArgs = await options.beforeSubmit(finalArgs as SvexNormalizedOutput<Output>);
				} catch (err) {
					if (uploadedStorageIds.length > 0 && options?.onUploadRollback) {
						try {
							await options.onUploadRollback([...uploadedStorageIds]);
						} catch {
							// Preservar error original de beforeSubmit
						}
					}
					throw err;
				}
			}
			if (isStale()) return staleResult();

			// 6. Invocar la mutation de Convex
			const client = getClient();
			const typedArgs = finalArgs as FunctionArgs<NonNullable<Mutation>>;
			const optimisticFn = options?.optimistic as
				| ((
						localStore: Parameters<
							NonNullable<SvexBaseFormOptions<Input, Output, NonNullable<Mutation>>['optimistic']>
						>[0],
						args: FunctionArgs<NonNullable<Mutation>>
				  ) => void)
				| undefined;

			const rawMutationResult: unknown = await client.mutation(
				mutationRef,
				typedArgs,
				optimisticFn
					? {
							optimisticUpdate(localStore) {
								optimisticFn(localStore, typedArgs);
							}
						}
					: undefined
			);
			if (isStale()) return staleResult();

			// 7. Si el servidor devolvió `{ __svex: 'validation', issues }` sin throw (ej. svexCheck con archivos)
			if (isSvexValidationError(rawMutationResult)) {
				return failWithServerValidation(rawMutationResult.issues);
			}

			type MutationReturn =
				Mutation extends FunctionReference<'mutation'>
					? Awaited<FunctionReturnType<Mutation>>
					: HandlerResult;
			const typedResult = rawMutationResult as MutationReturn;
			result = typedResult;

			let clientMsg: SvexClientMessage | null = null;
			if (isSvexMessage(rawMutationResult)) {
				clientMsg = {
					type: rawMutationResult.type,
					text: rawMutationResult.text,
					data: rawMutationResult.data,
					meta: rawMutationResult.meta
				};
				emitMessage(clientMsg);
			}

			const submitCtx = makeSubmitContext(clientMsg);
			try {
				await (
					options?.onSuccess as
						((r: MutationReturn, c: SvexSubmitContext<Input>) => void | Promise<void>) | undefined
				)?.(typedResult, submitCtx);
				await getSvexValidConfig().onSuccess?.(typedResult, submitCtx);
			} catch {
				// La mutation en Convex ya confirmó; evitar que un error en el callback de UI
				// se reporte falsamente como fallo del servidor o dispare onError.
			}

			if (!actionTakenByCallback && getDefaultResetOnSuccess() && !isStale()) {
				resetInternal(undefined, true);
			}

			return {
				ok: true,
				data: typedResult,
				message: clientMsg
			};
		} catch (err) {
			if (isStale()) return staleResult();
			const parsed = parseServerError(err, getSvexValidConfig());
			if (parsed.kind === 'validation') {
				return failWithServerValidation(parsed.payload.issues);
			}

			serverError = parsed.message.text;
			emitMessage(parsed.message);
			const formErr: SvexFormError = {
				type: 'server',
				message: parsed.message.text,
				data: parsed.kind === 'message' ? parsed.message.data : parsed.data,
				raw: err
			};
			emitError(formErr, makeSubmitContext(parsed.message));
			return { ok: false, error: formErr };
		} finally {
			if (mySeq === submitSeq) {
				pending = false;
				uploading = false;
			}
		}
	}

	function getFieldAttachment(fieldName: string, radioValue?: string): Attachment<HTMLElement> {
		if (parseDotPath(fieldName).length === 0) {
			return () => {};
		}
		const cacheKey = radioValue !== undefined ? `${fieldName}::radio::${radioValue}` : fieldName;
		const cached = attachmentCache.get(cacheKey);
		if (cached) {
			return cached;
		}

		const attach: Attachment<HTMLElement> = (node) => {
			if (!isFormControl(node)) {
				return;
			}

			let group = elementsByField.get(fieldName);
			if (!group) {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity
				group = new Set<FormControlElement>();
				elementsByField.set(fieldName, group);
			}
			group.add(node);

			// Sincronización reactiva DOM <- data segura (respeta <input type="file">, <input type="number"> activo y <select>)
			let initialized = false;
			$effect(() => {
				const val = getDataValue(fieldName);
				if (!initialized) {
					initialized = true;
					if (val !== undefined) {
						syncControlValue(node, val, group, { skipActiveNumber: false });
						if (isFileInput(node)) {
							lastSyncedFileInputs.set(node, node.files ? Array.from(node.files) : []);
						}
					} else if (node instanceof HTMLSelectElement && !node.multiple && node.value !== '') {
						untrack(() => {
							setDataValue(fieldName, node.value);
							const segments = parseDotPath(fieldName);
							if (segments.length > 0 && getByPath(baseline, segments) === undefined) {
								setByPath(baseline, segments, node.value);
							}
						});
					}
					return;
				}
				syncControlValue(node, val, group, { skipActiveNumber: true });
				if (isFileInput(node)) {
					lastSyncedFileInputs.set(node, node.files ? Array.from(node.files) : []);
				}
			});

			const isFile = isFileInput(node);
			const isCheckOrSelect =
				node instanceof HTMLSelectElement ||
				(node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio'));
			const controlKind: 'file' | 'discrete' | 'text' = isFile
				? 'file'
				: isCheckOrSelect
					? 'discrete'
					: 'text';

			const onInputOrChange = (event: Event) => {
				// Capturar currentTarget síncronamente antes de cualquier operación asíncrona
				const target = event.currentTarget;
				if (!isFormControl(target)) return;

				if (isFileInput(target)) {
					lastSyncedFileInputs.set(target, target.files ? Array.from(target.files) : []);
				}
				const nextValue = mergeFileControlValue(
					fieldName,
					target,
					readControlValue(target, group, getDataValue(fieldName))
				);
				setDataValue(fieldName, nextValue);
				dirtyFields[fieldName] = true;
				serverErrorFields.delete(fieldName);

				if (isFile) {
					revokeUnusedObjectUrls();
				}

				scheduleFieldValidation(fieldName, controlKind);
			};

			const onFocusOut = () => {
				handleFieldBlur(fieldName);
			};

			if (isFile || isCheckOrSelect) {
				node.addEventListener('change', onInputOrChange);
			} else {
				node.addEventListener('input', onInputOrChange);
			}
			node.addEventListener('focusout', onFocusOut);

			return () => {
				if (isFile || isCheckOrSelect) {
					node.removeEventListener('change', onInputOrChange);
				} else {
					node.removeEventListener('input', onInputOrChange);
				}
				node.removeEventListener('focusout', onFocusOut);

				group.delete(node);
				if (group.size === 0) {
					elementsByField.delete(fieldName);
					clearFieldTimer(fieldName);
				}
			};
		};

		attachmentCache.set(cacheKey, attach);
		return attach;
	}

	const formAttachment: Attachment<HTMLFormElement> = (formEl) => {
		const prevNoValidate = formEl.noValidate;
		formEl.noValidate = true;

		const onSubmit = (event: SubmitEvent) => {
			event.preventDefault();
			// Capturar currentTarget antes de cualquier await
			const formNode = event.currentTarget;
			if (!formNode) return;
			void submit();
		};

		const onReset = (event: Event) => {
			event.preventDefault();
			reset();
		};

		formEl.addEventListener('submit', onSubmit);
		formEl.addEventListener('reset', onReset);

		return () => {
			formEl.noValidate = prevNoValidate;
			formEl.removeEventListener('submit', onSubmit);
			formEl.removeEventListener('reset', onReset);
		};
	};

	function field<K extends SvexFieldPaths<Input>>(
		name: K
	): SvexFieldProps<SvexFieldValueAtPath<Input, K>>;
	function field<K extends SvexFieldPaths<Input>>(name: K, radioValue: string): SvexRadioFieldProps;
	function field(
		name: SvexFieldPaths<Input>,
		radioValue?: string
	): SvexFieldProps | SvexRadioFieldProps {
		const fieldName = String(name);
		const errorMsg = lookupIssueMessage(issues, fieldName);
		const currentVal = getDataValue(fieldName);
		const attach = getFieldAttachment(fieldName, radioValue);

		if (radioValue !== undefined) {
			const isChecked =
				(typeof currentVal === 'string' || typeof currentVal === 'number') &&
				String(currentVal) === radioValue;
			const radioProps: SvexRadioFieldProps = {
				name: fieldName,
				value: radioValue,
				checked: isChecked,
				[FIELD_ATTACH_KEY]: attach
			};
			if (errorMsg) {
				radioProps['aria-invalid'] = 'true';
			}
			return radioProps;
		}

		const props: Record<PropertyKey, unknown> = {
			name: fieldName,
			[FIELD_ATTACH_KEY]: attach
		};

		if (errorMsg) {
			props['aria-invalid'] = 'true';
		}

		// En SSR (sin DOM) inyectar value/checked para HTML pre-rellenado; en navegador el attachment sincroniza según el tipo real del input
		if (typeof document === 'undefined') {
			if (typeof currentVal === 'boolean') {
				props.checked = currentVal;
			} else if (typeof currentVal === 'string') {
				props.value = currentVal;
			} else if (typeof currentVal === 'number' && Number.isFinite(currentVal)) {
				props.value = currentVal;
			}
		}

		return props as SvexFieldProps;
	}

	const errorsProxy = new Proxy({} as SvexErrorsProxy<Input>, {
		get(_target, prop) {
			if (prop === 'all') {
				return issues;
			}
			if (prop === 'of') {
				return (fieldName: string) => lookupIssueMessage(issues, fieldName);
			}
			if (typeof prop === 'string') {
				return lookupIssueMessage(issues, prop);
			}
			return undefined;
		},
		has(_target, prop) {
			if (prop === 'all' || prop === 'of') return true;
			if (typeof prop === 'string') {
				return lookupIssueMessage(issues, prop) !== undefined;
			}
			return false;
		},
		ownKeys() {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const keys = new Set<string>(['all', 'of']);
			for (const issue of issues) {
				keys.add(issue.path);
			}
			return Array.from(keys);
		},
		getOwnPropertyDescriptor(_target, prop) {
			if (prop === 'all') {
				return { value: issues, enumerable: true, configurable: true };
			}
			if (prop === 'of') {
				return {
					value: (fieldName: string) => lookupIssueMessage(issues, fieldName),
					enumerable: true,
					configurable: true
				};
			}
			if (typeof prop === 'string') {
				const msg = lookupIssueMessage(issues, prop);
				if (msg !== undefined) {
					return { value: msg, enumerable: true, configurable: true };
				}
			}
			return undefined;
		}
	});

	// Construir `form`: ÚNICA propiedad enumerable = [FORM_ATTACH_KEY]; resto non-enumerable
	const formHandle: Record<PropertyKey, unknown> = {
		[FORM_ATTACH_KEY]: formAttachment
	};

	const sharedDescriptors: PropertyDescriptorMap = {
		pending: { get: () => pending, enumerable: false, configurable: true },
		uploading: { get: () => uploading, enumerable: false, configurable: true },
		dirty: { get: () => dirty, enumerable: false, configurable: true },
		dirtyFields: { get: () => dirtyFields, enumerable: false, configurable: true },
		touchedFields: { get: () => touchedFields, enumerable: false, configurable: true },
		submitted: { get: () => submitted, enumerable: false, configurable: true },
		valid: { get: () => valid, enumerable: false, configurable: true },
		hasServerUpdate: { get: () => hasServerUpdate, enumerable: false, configurable: true },
		message: { get: () => message, enumerable: false, configurable: true },
		result: { get: () => result, enumerable: false, configurable: true },
		serverError: { get: () => serverError, enumerable: false, configurable: true },
		progress: { value: progress, enumerable: false, configurable: true },
		abortUpload: { value: abortUpload, enumerable: false, configurable: true },
		preview: { value: preview, enumerable: false, configurable: true },
		files: { value: files, enumerable: false, configurable: true },
		validate: { value: validate, enumerable: false, configurable: true },
		submit: { value: submit, enumerable: false, configurable: true },
		reset: { value: reset, enumerable: false, configurable: true },
		keep: { value: keep, enumerable: false, configurable: true },
		load: { value: load, enumerable: false, configurable: true },
		syncServerData: { value: syncServerData, enumerable: false, configurable: true },
		setError: { value: setError, enumerable: false, configurable: true },
		setIssues: { value: setIssues, enumerable: false, configurable: true },
		clearErrors: { value: clearErrors, enumerable: false, configurable: true }
	};

	Object.defineProperties(formHandle, sharedDescriptors);

	function destroy(): void {
		destroyed = true;
		submitSeq++;
		globalValidationSeq++;
		clearAllTimers();
		abortAllFieldValidators();
		abortUpload();
		pending = false;
		uploading = false;
		revokeAllObjectUrls();
		for (const child of scopedForms.values()) {
			child.destroy();
		}
		scopedForms.clear();
		serverErrorFields.clear();
		elementsByField.clear();
		attachmentCache.clear();
	}

	function forKey(
		key: string | number,
		overrides?: SvexFormForOverrides<Input, Output, Mutation, HandlerResult>
	): SvexFormController<Input, Output, Mutation, HandlerResult> {
		const strKey = String(key);
		let existing = scopedForms.get(strKey);
		if (!existing) {
			const mergedOptions: InternalFormOptions<Input, Output, Mutation, HandlerResult> = {
				...(options ?? {}),
				...(overrides ?? {})
			};
			existing = createFormInstance<Schema, Input, Output, Mutation, HandlerResult>(
				schema,
				mutationRef,
				submitHandler,
				getClient,
				mergedOptions,
				true
			);
			scopedForms.set(strKey, existing);
		}
		return existing;
	}

	// Efecto reactivo en ciclo de vida de componente:
	// 1. Sincronización en tiempo real de `initial: () => doc` (sin pisar si dirty === true)
	// 2. Limpieza de timers y ObjectURLs al desmontar el componente
	try {
		if (hasReactiveInitial) {
			let hasRunOnce = false;
			$effect(() => {
				const fn = options?.initial as () => Partial<SvexEditableInput<Input>> | null | undefined;
				const nextRaw = fn();
				const nextObj =
					nextRaw && typeof nextRaw === 'object'
						? deepCloneEditable(nextRaw as Record<string, unknown>)
						: null;

				if (!hasRunOnce) {
					hasRunOnce = true;
					if (nextObj && isServerRecordEmpty(baseline) && !untrack(() => dirty)) {
						baseline = deepCloneEditable(nextObj);
						replaceDataContents(nextObj);
						syncAllMountedControls(true);
						if (getValidateMode() === 'eager') {
							void runEagerValidation();
						}
					}
					return;
				}

				if (!nextObj) return;

				const currentBaseline = baseline;
				if (areValuesEqual(nextObj, currentBaseline)) {
					return;
				}

				const isCurrentlyDirty = untrack(() => dirty);
				if (!isCurrentlyDirty) {
					baseline = deepCloneEditable(nextObj);
					replaceDataContents(nextObj);
					hasServerUpdate = false;
					pendingServerSnapshot = null;
					syncAllMountedControls(true);
					if (getValidateMode() === 'eager') {
						void runEagerValidation();
					}
				} else {
					pendingServerSnapshot = deepCloneEditable(nextObj);
					hasServerUpdate = true;
				}
			});
		}

		$effect(() => {
			if (getValidateMode() !== 'eager') return;
			untrack(() => {
				void runEagerValidation();
			});
		});

		$effect(() => {
			return () => {
				destroy();
			};
		});
	} catch {
		// Instanciado fuera de un componente Svelte o $effect.root: funciona igualmente y se limpia con destroy()
	}

	return {
		form: formHandle as unknown as SvexFormElementHandle<Input, Output, Mutation, HandlerResult>,
		data: data as SvexEditableInput<Input>,
		errors: errorsProxy,
		field,
		for: forKey,
		destroy,
		get pending() {
			return pending;
		},
		get uploading() {
			return uploading;
		},
		get dirty() {
			return dirty;
		},
		get dirtyFields() {
			return dirtyFields;
		},
		get touchedFields() {
			return touchedFields;
		},
		get submitted() {
			return submitted;
		},
		get valid() {
			return valid;
		},
		get hasServerUpdate() {
			return hasServerUpdate;
		},
		get message() {
			return message;
		},
		get result() {
			return result;
		},
		get serverError() {
			return serverError;
		},
		progress,
		abortUpload,
		preview,
		files,
		validate,
		submit,
		reset,
		keep,
		load,
		syncServerData,
		setError,
		setIssues,
		clearErrors
	};
}

/**
 * Crea un controlador reactivo de validación cliente ↔ servidor en Svelte 5:
 * - Con `mutationRef` de Convex (`svexValid(schema, api.productos.crear, options?)`)
 * - Con handler async para endpoints SvelteKit `+server.ts` o APIs externas (`svexValid(schema, async (data, ctx) => ..., options?)`)
 * - Sin 2.º argumento para validación pura en cliente (`svexValid(schema, options?)`)
 * - Funciona con `<form {...p.form}>`, sin `<form>` (controles sueltos `{...p.field(...)}`), solo archivos y en listas con `.for(key)`.
 */
export function svexValid<Schema extends StandardSchemaV1>(
	schema: Schema,
	options?: SvexFormOptions<InferFormInput<Schema>, InferFormOutput<Schema>, undefined>
): SvexFormController<InferFormInput<Schema>, InferFormOutput<Schema>, undefined>;
export function svexValid<Schema extends StandardSchemaV1, TResult = void>(
	schema: Schema,
	handler: SvexClientSubmitHandler<InferFormInput<Schema>, InferFormOutput<Schema>, TResult>,
	options?: SvexFormOptions<
		InferFormInput<Schema>,
		InferFormOutput<Schema>,
		undefined,
		SvexResolvedHandlerResult<TResult>
	>
): SvexFormController<
	InferFormInput<Schema>,
	InferFormOutput<Schema>,
	undefined,
	SvexResolvedHandlerResult<TResult>
>;
export function svexValid<
	Schema extends StandardSchemaV1,
	Mutation extends FunctionReference<'mutation'>
>(
	schema: Schema,
	mutationRef: SvexCheckMutationCompatibility<InferFormOutput<Schema>, Mutation>,
	...args: Record<string, never> extends SvexFormOptions<
		InferFormInput<Schema>,
		InferFormOutput<Schema>,
		Mutation
	>
		? [options?: SvexFormOptions<InferFormInput<Schema>, InferFormOutput<Schema>, Mutation>]
		: [options: SvexFormOptions<InferFormInput<Schema>, InferFormOutput<Schema>, Mutation>]
): SvexFormController<InferFormInput<Schema>, InferFormOutput<Schema>, Mutation>;
export function svexValid<
	Schema extends StandardSchemaV1,
	Mutation extends FunctionReference<'mutation'>
>(
	schema: Schema,
	mutationRef: Mutation,
	options: SvexBaseFormOptions<InferFormInput<Schema>, InferFormOutput<Schema>, Mutation> & {
		beforeSubmit: (
			values: SvexNormalizedOutput<InferFormOutput<Schema>>
		) => Promise<Record<string, unknown>> | Record<string, unknown>;
		extra?: Record<string, unknown> | (() => Record<string, unknown> | undefined);
	}
): SvexFormController<InferFormInput<Schema>, InferFormOutput<Schema>, Mutation>;
export function svexValid<Schema extends StandardSchemaV1>(
	schema: Schema,
	mutationOrHandlerOrOptions?:
		| FunctionReference<'mutation'>
		| SvexClientSubmitHandler<InferFormInput<Schema>, InferFormOutput<Schema>, unknown>
		| InternalFormOptions<InferFormInput<Schema>, InferFormOutput<Schema>, undefined>,
	maybeOptions?: InternalFormOptions<
		InferFormInput<Schema>,
		InferFormOutput<Schema>,
		FunctionReference<'mutation'> | undefined,
		unknown
	>
): SvexFormController<
	InferFormInput<Schema>,
	InferFormOutput<Schema>,
	FunctionReference<'mutation'> | undefined,
	unknown
> {
	const hasMutation = isConvexFunctionRef(mutationOrHandlerOrOptions);
	const hasHandler = typeof mutationOrHandlerOrOptions === 'function';
	const mutationRef = hasMutation ? mutationOrHandlerOrOptions : undefined;
	const submitHandler = hasHandler ? mutationOrHandlerOrOptions : undefined;
	const resolvedOptions =
		hasMutation || hasHandler
			? maybeOptions
			: (mutationOrHandlerOrOptions as
					| InternalFormOptions<
							InferFormInput<Schema>,
							InferFormOutput<Schema>,
							FunctionReference<'mutation'> | undefined,
							unknown
					  >
					| undefined);

	const getClient = createConvexClientResolver(resolvedOptions?.client);

	return createFormInstance(schema, mutationRef, submitHandler, getClient, resolvedOptions, false);
}
