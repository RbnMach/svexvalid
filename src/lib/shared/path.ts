import { isPlainObject } from './protocol.js';

export type PathKey = string | number;

export const MAX_PATH_DEPTH = 32;
export const MAX_ARRAY_INDEX = 10_000;
export const MAX_TRAVERSAL_NODES = 20_000;

const FORBIDDEN_PATH_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

export function isForbiddenPathKey(key: PropertyKey): boolean {
	return typeof key === 'string' && FORBIDDEN_PATH_KEYS.has(key);
}

function unwrapSegmentKey(segment: PropertyKey | { readonly key: PropertyKey }): PropertyKey {
	if (typeof segment === 'object' && segment !== null && 'key' in segment) {
		return segment.key;
	}
	return segment;
}

/**
 * Extrae segmentos seguros (`string | number`) desde una ruta de `StandardSchemaV1.Issue`
 * (soporta tanto arrays de Zod como objetos `{ key }` de Valibot).
 * Bloquea claves peligrosas (`__proto__`, `constructor`, `prototype`) y acota la profundidad.
 */
export function extractPathSegments(
	path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
): PathKey[] {
	if (!path || path.length === 0) {
		return [];
	}

	const segments: PathKey[] = [];
	const limit = Math.min(path.length, MAX_PATH_DEPTH);

	for (let i = 0; i < limit; i++) {
		const raw = unwrapSegmentKey(path[i]);
		if (typeof raw === 'symbol' || isForbiddenPathKey(raw)) {
			return [];
		}
		if (typeof raw === 'number') {
			if (!Number.isInteger(raw) || raw < 0) {
				return [];
			}
			segments.push(raw);
		} else {
			const key = String(raw);
			if (isForbiddenPathKey(key)) {
				return [];
			}
			segments.push(key);
		}
	}

	return segments;
}

export function formatPath(
	path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
): string {
	const segments = extractPathSegments(path);
	return segments.length === 0 ? '$form' : segments.join('.');
}

export function parseDotPath(path: string): PathKey[] {
	if (!path || path === '$form') {
		return [];
	}

	const parts = path.split('.');
	if (parts.length > MAX_PATH_DEPTH) {
		return [];
	}

	const segments: PathKey[] = [];
	for (const part of parts) {
		if (!part || isForbiddenPathKey(part)) {
			return [];
		}
		if (/^(0|[1-9]\d*)$/.test(part)) {
			const num = Number(part);
			segments.push(Number.isSafeInteger(num) && num <= MAX_ARRAY_INDEX ? num : part);
		} else {
			segments.push(part);
		}
	}
	return segments;
}

export function getByPath(root: unknown, segments: ReadonlyArray<PathKey>): unknown {
	if (segments.length === 0) {
		return root;
	}

	let current: unknown = root;
	for (const key of segments) {
		if (current === null || current === undefined) {
			return undefined;
		}
		if (isForbiddenPathKey(key)) {
			return undefined;
		}
		if (Array.isArray(current)) {
			const idx = typeof key === 'number' ? key : Number(key);
			if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
				return undefined;
			}
			current = current[idx];
		} else if (isPlainObject(current)) {
			const prop = String(key);
			if (!Object.prototype.hasOwnProperty.call(current, prop)) {
				return undefined;
			}
			current = current[prop];
		} else {
			return undefined;
		}
	}

	return current;
}

export function setByPath(
	root: Record<string, unknown>,
	segments: ReadonlyArray<PathKey>,
	value: unknown
): boolean {
	if (segments.length === 0 || segments.length > MAX_PATH_DEPTH) {
		return false;
	}

	for (const seg of segments) {
		if (isForbiddenPathKey(seg)) {
			return false;
		}
	}

	let current: unknown = root;
	for (let i = 0; i < segments.length - 1; i++) {
		const key = segments[i];
		const nextKey = segments[i + 1];
		const shouldCreateArray = typeof nextKey === 'number';

		if (Array.isArray(current)) {
			const idx = typeof key === 'number' ? key : Number(key);
			if (!Number.isInteger(idx) || idx < 0 || idx > MAX_ARRAY_INDEX) {
				return false;
			}
			const existing: unknown = current[idx];
			if (!Array.isArray(existing) && !isPlainObject(existing)) {
				current[idx] = shouldCreateArray ? [] : {};
			}
			current = current[idx];
		} else if (isPlainObject(current)) {
			const prop = String(key);
			const existing = Object.prototype.hasOwnProperty.call(current, prop)
				? current[prop]
				: undefined;
			if (!Array.isArray(existing) && !isPlainObject(existing)) {
				current[prop] = shouldCreateArray ? [] : {};
			}
			current = current[prop];
		} else {
			return false;
		}
	}

	const lastKey = segments[segments.length - 1];
	if (Array.isArray(current)) {
		const idx = typeof lastKey === 'number' ? lastKey : Number(lastKey);
		if (!Number.isInteger(idx) || idx < 0 || idx > MAX_ARRAY_INDEX) {
			return false;
		}
		current[idx] = value;
		return true;
	}

	if (isPlainObject(current)) {
		current[String(lastKey)] = value;
		return true;
	}

	return false;
}

function cloneContainerInternal<T>(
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

	const objRef = value as object;
	if (ancestors.has(objRef)) {
		return (Array.isArray(value) ? [] : {}) as unknown as T;
	}

	if (Array.isArray(value)) {
		budget.count++;
		ancestors.add(objRef);
		try {
			const cloned: unknown[] = value.map((item: unknown) =>
				cloneContainerInternal(item, depth + 1, ancestors, budget)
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
			out[k] = cloneContainerInternal(v, depth + 1, ancestors, budget);
		}
		return out as T;
	} finally {
		ancestors.delete(objRef);
	}
}

/**
 * Clona contenedores planos (objetos y arrays) preservando instancias especiales (`File`, `Blob`, `Date`, etc.)
 * sin riesgo de prototype pollution, referencias circulares ni ataques DAG de profundidad/nodos.
 */
export function cloneContainerValue<T>(value: T, depth = 0): T {
	return cloneContainerInternal(value, depth, new WeakSet<object>(), { count: 0 });
}
