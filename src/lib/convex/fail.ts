import { ConvexError } from 'convex/values';
import { isForbiddenPathKey, parseDotPath } from '../shared/path.js';
import {
	isPlainObject,
	isPlainRecord,
	type SvexIssue,
	type SvexValidationPayload
} from '../shared/protocol.js';
import { DEFAULT_MAX_ISSUES } from '../shared/standard.js';
import type { SvexFailInput, SvexFailRecord } from './types.js';

export function normalizeSafeIssuePath(path: string): string {
	if (!path || path === '$form') {
		return '$form';
	}
	return parseDotPath(path).length > 0 ? path : '$form';
}

export function normalizeFailInput(
	first: SvexFailInput,
	second?: string,
	maxIssues = DEFAULT_MAX_ISSUES
): SvexIssue[] {
	const safeMax =
		typeof maxIssues === 'number' && Number.isFinite(maxIssues) && maxIssues >= 1
			? Math.floor(maxIssues)
			: DEFAULT_MAX_ISSUES;

	if (typeof first === 'string') {
		if (second !== undefined) {
			const safeMessage =
				typeof second === 'string' && second.length > 0 ? second : 'Error de validación';
			return [{ path: normalizeSafeIssuePath(first), message: safeMessage }];
		}
		const safeMessage = first.length > 0 ? first : 'Error de validación';
		return [{ path: '$form', message: safeMessage }];
	}

	if (Array.isArray(first)) {
		const normalized: SvexIssue[] = [];
		const limit = Math.min(first.length, safeMax);
		for (let i = 0; i < limit; i++) {
			const issue: unknown = first[i];
			if (isPlainRecord(issue) && typeof issue.message === 'string') {
				const rawPath = typeof issue.path === 'string' ? issue.path : '$form';
				normalized.push({ path: normalizeSafeIssuePath(rawPath), message: issue.message });
			}
		}
		return normalized.length > 0 ? normalized : [{ path: '$form', message: 'Error de validación' }];
	}

	if (isPlainObject(first)) {
		const normalized: SvexIssue[] = [];
		for (const [key, val] of Object.entries(first)) {
			if (normalized.length >= safeMax) break;
			if (isForbiddenPathKey(key) || key.split('.').some((seg) => isForbiddenPathKey(seg))) {
				continue;
			}
			if (typeof val === 'string' && val.length > 0) {
				normalized.push({ path: normalizeSafeIssuePath(key), message: val });
			}
		}
		return normalized.length > 0 ? normalized : [{ path: '$form', message: 'Error de validación' }];
	}

	return [{ path: '$form', message: 'Error de validación' }];
}

function createValidationPayload(issues: SvexIssue[]): SvexValidationPayload {
	return {
		__svex: 'validation',
		issues
	};
}

/**
 * Lanza un `ConvexError` con contrato `__svex: 'validation'` (en mutations sin archivos revierte la BD;
 * dentro del callback de `svexValid(ctx, schema, args, async (data) => ...)` se intercepta automáticamente
 * para borrar los archivos nuevos sin revertir `_storage.delete`).
 *
 * Acepta una sola sintaxis unificada para los 3 casos:
 * - **Error general (`$form`):** `svexFail('No tienes permisos')`
 * - **1 campo específico:** `svexFail('email', 'Ese correo ya está registrado')`
 * - **Varios campos a la vez:** `svexFail({ email: 'En uso', slug: 'Ocupado' })`
 */
export function svexFail(message: string): never;
export function svexFail(path: string, message: string): never;
export function svexFail(fields: SvexFailRecord): never;
export function svexFail(issues: ReadonlyArray<SvexIssue>): never;
export function svexFail(first: SvexFailInput, second?: string): never {
	throw new ConvexError(createValidationPayload(normalizeFailInput(first, second)));
}

/**
 * Alias de `svexFail(message)`: lanza un error global apuntando a `'$form'`.
 */
export function svexFailForm(message: string): never {
	return svexFail(message);
}

/**
 * Alias de `svexFail(issues)`: lanza múltiples issues de validación por campo.
 */
export function svexFailIssues(issues: ReadonlyArray<SvexIssue>): never {
	return svexFail(issues);
}
