import type { GenericId } from 'convex/values';
import { normalizeMimeType } from '../shared/mime.js';
import type { SvexCleanupOptions, SvexMutationCtx, SvexStorageIdInput } from './types.js';

export {
	countExplicitFileEntries,
	detectFileEntries,
	type DetectedFileEntry
} from '../shared/file-detect.js';

/**
 * Shim ligero de `File` de 0 bytes en RAM para entornos V8 isolate donde `globalThis.File`
 * pueda no estar definido.
 */
export class SvexVirtualFile extends Blob {
	readonly name: string;
	readonly lastModified: number;
	readonly webkitRelativePath = '';
	readonly #virtualSize: number;

	constructor(name: string, size: number, contentType = '') {
		const normalized = normalizeMimeType(contentType);
		super([], { type: normalized });
		this.name = name;
		this.lastModified = Date.now();
		this.#virtualSize = Math.max(0, Number.isFinite(size) ? size : 0);
	}

	override get size(): number {
		return this.#virtualSize;
	}
}

/**
 * Asegura que `globalThis.File` exista en entornos V8 isolate que no lo definen nativamente,
 * instalando `SvexVirtualFile` antes de ejecutar validadores `v.file()` / `z.file()`.
 */
export function ensureGlobalFileShim(): void {
	if (typeof globalThis.File !== 'function') {
		(globalThis as unknown as { File?: typeof SvexVirtualFile }).File = SvexVirtualFile;
	}
}

/**
 * Construye una instancia compatible con `instanceof File` consumiendo 0 bytes de contenido en RAM,
 * fijando `.size` y `.type` con los metadatos reales obtenidos de Convex `_storage`.
 */
export function createVirtualFile(name: string, size: number, contentType = ''): File {
	const safeSize = Math.max(0, Number.isFinite(size) ? size : 0);
	const safeType = normalizeMimeType(contentType);

	if (typeof globalThis.File === 'function' && globalThis.File !== (SvexVirtualFile as unknown)) {
		const file = new globalThis.File([], name, { type: safeType });
		Object.defineProperty(file, 'size', {
			value: safeSize,
			configurable: true,
			enumerable: true
		});
		return file;
	}

	ensureGlobalFileShim();
	return new SvexVirtualFile(name, safeSize, safeType);
}

/**
 * Normaliza un valor de `Id<'_storage'>` único o arreglo a un `Set<string>` limpio.
 */
export function normalizeStorageIdSet(input: SvexStorageIdInput): Set<string> {
	const set = new Set<string>();
	if (!input) {
		return set;
	}
	if (typeof input === 'string') {
		if (input.length > 0) {
			set.add(input);
		}
		return set;
	}
	for (const id of input) {
		if (typeof id === 'string' && id.length > 0) {
			set.add(id);
		}
	}
	return set;
}

/**
 * Al editar un documento con 1 o varios archivos, borra de `_storage` únicamente los `Id<'_storage'>`
 * que estaban en `anteriores` y fueron quitados o reemplazados en `nuevos`.
 */
export async function svexCleanupFiles(
	ctx: Pick<SvexMutationCtx, 'storage'>,
	anteriores: SvexStorageIdInput,
	nuevos: SvexStorageIdInput,
	options?: SvexCleanupOptions
): Promise<void> {
	const prev = normalizeStorageIdSet(anteriores);
	if (prev.size === 0) {
		return;
	}

	const next = normalizeStorageIdSet(nuevos);
	const deleteFn =
		options?.deleteFile ?? ((id: string) => ctx.storage.delete(id as GenericId<'_storage'>));

	const deletions: Promise<void>[] = [];
	for (const id of prev) {
		if (!next.has(id)) {
			deletions.push(deleteFn(id));
		}
	}

	if (deletions.length > 0) {
		await Promise.allSettled(deletions);
	}
}
