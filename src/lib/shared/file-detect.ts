import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
	cloneContainerValue,
	extractPathSegments,
	getByPath,
	parseDotPath,
	setByPath,
	type PathKey
} from './path.js';
import { isPlainRecord } from './protocol.js';

export type DetectedFileEntry = {
	segments: PathKey[];
	dotPath: string;
	storageId: string;
};

function isDirectFileExpectedIssue(issue: StandardSchemaV1.Issue): boolean {
	if (!isPlainRecord(issue)) {
		return false;
	}

	const expected = issue.expected;
	const type = issue.type;
	const code = issue.code;

	// Valibot: { type: 'file', expected: 'File' } o { type: 'instance', expected: 'File' }
	if (type === 'file') {
		return true;
	}

	// Zod v4: { code: 'invalid_type', expected: 'file' | 'File' }
	if (
		code === 'invalid_type' &&
		typeof expected === 'string' &&
		expected.toLowerCase() === 'file'
	) {
		return true;
	}

	// Genérico Standard Schema / Valibot v.instance(File)
	if (typeof expected === 'string' && expected.toLowerCase() === 'file') {
		return true;
	}

	return false;
}

function isArrayTooBigIssue(issue: StandardSchemaV1.Issue): boolean {
	if (!isPlainRecord(issue)) {
		return false;
	}
	return (issue.origin === 'array' && issue.code === 'too_big') || issue.type === 'max_length';
}

function entryMapKey(segments: ReadonlyArray<PathKey>): string {
	return JSON.stringify(segments);
}

function addFileEntry(
	entries: Map<string, DetectedFileEntry>,
	segments: PathKey[],
	storageId: string
): void {
	if (segments.length === 0 || storageId.length === 0) {
		return;
	}
	const mapKey = entryMapKey(segments);
	if (!entries.has(mapKey)) {
		entries.set(mapKey, { segments, dotPath: segments.join('.'), storageId });
	}
}

function walkIssueTree(
	issue: StandardSchemaV1.Issue,
	args: unknown,
	parentSegments: ReadonlyArray<PathKey>,
	addCapped: (segments: PathKey[], storageId: string) => void,
	arrayProbeCandidates: PathKey[][],
	canAddMore: () => boolean,
	depth = 0
): void {
	if (depth > 6 || !canAddMore() || !isPlainRecord(issue)) {
		return;
	}

	const ownSegments = extractPathSegments(issue.path);
	// Tanto Valibot (`v.union` -> `issue.issues`) como Zod v4 (`z.union` -> `issue.errors`)
	// emiten rutas relativas al nodo union padre; concatenar evita colapsar claves repetidas (`item.item`)
	const effectiveSegments =
		parentSegments.length > 0 ? [...parentSegments, ...ownSegments] : ownSegments;

	if (effectiveSegments.length > 0) {
		if (isDirectFileExpectedIssue(issue)) {
			const value = getByPath(args, effectiveSegments);
			if (typeof value === 'string' && value.length > 0) {
				addCapped(effectiveSegments, value);
			}
		} else if (isArrayTooBigIssue(issue)) {
			arrayProbeCandidates.push(effectiveSegments);
		}
	}

	// Descender por sub-issues de Valibot (`v.union`: rutas relativas al padre)
	if (Array.isArray(issue.issues)) {
		for (const sub of issue.issues) {
			if (!canAddMore()) break;
			walkIssueTree(
				sub as StandardSchemaV1.Issue,
				args,
				effectiveSegments,
				addCapped,
				arrayProbeCandidates,
				canAddMore,
				depth + 1
			);
		}
	}

	// Descender por ramas de Zod v4 (`z.union`: rutas relativas al padre)
	if (Array.isArray(issue.errors)) {
		for (const branch of issue.errors) {
			if (!canAddMore()) break;
			if (Array.isArray(branch)) {
				for (const sub of branch) {
					if (!canAddMore()) break;
					walkIssueTree(
						sub as StandardSchemaV1.Issue,
						args,
						effectiveSegments,
						addCapped,
						arrayProbeCandidates,
						canAddMore,
						depth + 1
					);
				}
			} else {
				walkIssueTree(
					branch as StandardSchemaV1.Issue,
					args,
					effectiveSegments,
					addCapped,
					arrayProbeCandidates,
					canAddMore,
					depth + 1
				);
			}
		}
	}
}

function probeHasFileAtTarget(
	issue: StandardSchemaV1.Issue,
	targetKey: string,
	parentSegments: ReadonlyArray<PathKey> = [],
	depth = 0
): boolean {
	if (depth > 6 || !isPlainRecord(issue)) {
		return false;
	}
	const ownSegments = extractPathSegments(issue.path);
	const effectiveSegments =
		parentSegments.length > 0 ? [...parentSegments, ...ownSegments] : ownSegments;

	if (isDirectFileExpectedIssue(issue) && entryMapKey(effectiveSegments) === targetKey) {
		return true;
	}

	if (Array.isArray(issue.issues)) {
		for (const sub of issue.issues) {
			if (
				probeHasFileAtTarget(sub as StandardSchemaV1.Issue, targetKey, effectiveSegments, depth + 1)
			) {
				return true;
			}
		}
	}

	if (Array.isArray(issue.errors)) {
		for (const branch of issue.errors) {
			if (Array.isArray(branch)) {
				for (const sub of branch) {
					if (
						probeHasFileAtTarget(
							sub as StandardSchemaV1.Issue,
							targetKey,
							effectiveSegments,
							depth + 1
						)
					) {
						return true;
					}
				}
			} else if (
				probeHasFileAtTarget(
					branch as StandardSchemaV1.Issue,
					targetKey,
					effectiveSegments,
					depth + 1
				)
			) {
				return true;
			}
		}
	}

	return false;
}

function collectExplicitFileEntries(
	current: unknown,
	remainingSegments: ReadonlyArray<PathKey>,
	resolvedPrefix: PathKey[],
	entries: Map<string, DetectedFileEntry>,
	cap: number
): void {
	if (entries.size >= cap) {
		return;
	}
	if (remainingSegments.length === 0) {
		if (typeof current === 'string' && current.length > 0) {
			addFileEntry(entries, resolvedPrefix, current);
		} else if (Array.isArray(current)) {
			for (let i = 0; i < current.length && entries.size < cap; i++) {
				const item: unknown = current[i];
				if (typeof item === 'string' && item.length > 0) {
					addFileEntry(entries, [...resolvedPrefix, i], item);
				}
			}
		}
		return;
	}

	const [head, ...tail] = remainingSegments;
	if (head === '*') {
		if (Array.isArray(current)) {
			for (let i = 0; i < current.length && entries.size < cap; i++) {
				collectExplicitFileEntries(current[i], tail, [...resolvedPrefix, i], entries, cap);
			}
		}
		return;
	}

	const next = getByPath(current, [head]);
	if (next !== undefined) {
		collectExplicitFileEntries(next, tail, [...resolvedPrefix, head], entries, cap);
	}
}

export function countExplicitFileEntries(
	args: unknown,
	explicitFilePaths: ReadonlyArray<string> | undefined,
	maxFiles: number
): number {
	if (!explicitFilePaths || explicitFilePaths.length === 0) {
		return 0;
	}
	const entries = new Map<string, DetectedFileEntry>();
	const cap = maxFiles + 1;
	for (const rawPath of explicitFilePaths) {
		if (entries.size >= cap) break;
		const segments = parseDotPath(rawPath);
		if (segments.length === 0) continue;
		collectExplicitFileEntries(args, segments, [], entries, cap);
	}
	return entries.size;
}

/**
 * Auto-detecta rutas de un Standard Schema que esperan `File` y recibieron `Id<'_storage'>` (`string`),
 * incluyendo:
 * 1. Issues directos de Valibot (`type: 'file'`), Zod (`expected: 'file'`) y uniones (`v.union`/`z.union`).
 * 2. Escape hatch explícito `explicitFilePaths` (incluyendo comodines `items.*.foto`).
 * 3. Sonda en memoria para arrays de archivos en Zod v4 que hacen short-circuit con `.max(N)`.
 */
export async function detectFileEntries(
	schema: StandardSchemaV1,
	args: unknown,
	firstIssues: ReadonlyArray<StandardSchemaV1.Issue> | undefined,
	explicitFilePaths?: ReadonlyArray<string>,
	maxEntries?: number
): Promise<DetectedFileEntry[]> {
	const entries = new Map<string, DetectedFileEntry>();
	const cap =
		typeof maxEntries === 'number' && Number.isFinite(maxEntries) && maxEntries >= 1
			? Math.floor(maxEntries) + 1
			: Number.POSITIVE_INFINITY;

	const addCapped = (segments: PathKey[], storageId: string) => {
		if (entries.size >= cap) return;
		addFileEntry(entries, segments, storageId);
	};

	// 1. Escape hatch explícito `options.files`
	if (explicitFilePaths && explicitFilePaths.length > 0) {
		for (const rawPath of explicitFilePaths) {
			if (entries.size >= cap) break;
			const segments = parseDotPath(rawPath);
			if (segments.length === 0) continue;
			collectExplicitFileEntries(args, segments, [], entries, cap);
		}
	}

	if (!firstIssues || firstIssues.length === 0 || entries.size >= cap) {
		return Array.from(entries.values());
	}

	const arrayProbeCandidates: PathKey[][] = [];

	// 2. Detección directa + recursiva (uniones con objetos/records anidados) desde los issues de la Pasada 1
	const canAddMore = () => entries.size < cap;
	for (const issue of firstIssues) {
		if (!canAddMore()) break;
		walkIssueTree(issue, args, [], addCapped, arrayProbeCandidates, canAddMore);
	}

	// 3. Sonda en memoria (0 lecturas a BD) para arrays de File que fallaron .max(N) en Zod v4
	//    Soporta también arrays mixtos (ej. ['st_1', 'st_2', '']) para impedir fuga de huérfanos.
	if (arrayProbeCandidates.length > 0 && isPlainRecord(args) && entries.size < cap) {
		const probed = new Set<string>();
		for (const segments of arrayProbeCandidates) {
			if (entries.size >= cap) break;
			const key = entryMapKey(segments);
			if (probed.has(key)) continue;
			probed.add(key);

			const value = getByPath(args, segments);
			if (!Array.isArray(value) || value.length <= 1) {
				continue;
			}

			const firstString = value.find(
				(item): item is string => typeof item === 'string' && item.length > 0
			);
			if (!firstString) {
				continue;
			}

			// Si ya se detectó algún índice como File, añadir todos los storageId string sin nueva sonda
			const alreadyHasItem = value.some(
				(item, idx) =>
					typeof item === 'string' &&
					item.length > 0 &&
					entries.has(entryMapKey([...segments, idx]))
			);
			if (alreadyHasItem) {
				for (let i = 0; i < value.length && entries.size < cap; i++) {
					const item: unknown = value[i];
					if (typeof item === 'string' && item.length > 0) {
						addCapped([...segments, i], item);
					}
				}
				continue;
			}

			const probeClone = cloneContainerValue(args);
			if (!setByPath(probeClone, segments, [firstString])) {
				continue;
			}
			const probeResult = await schema['~standard'].validate(probeClone);
			const probeIssues = probeResult.issues;
			if (!probeIssues || probeIssues.length === 0) {
				continue;
			}

			const targetKey = entryMapKey([...segments, 0]);
			const expectsFile = probeIssues.some((issue) => probeHasFileAtTarget(issue, targetKey));
			if (expectsFile) {
				for (let i = 0; i < value.length && entries.size < cap; i++) {
					const item: unknown = value[i];
					if (typeof item === 'string' && item.length > 0) {
						addCapped([...segments, i], item);
					}
				}
			}
		}
	}

	return Array.from(entries.values());
}
