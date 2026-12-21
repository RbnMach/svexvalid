import { isForbiddenPathKey, parseDotPath } from './path.js';
import { isPlainObject, isPlainRecord, type SvexFailInput, type SvexIssue } from './protocol.js';
import { DEFAULT_MAX_ISSUES } from './standard.js';

function resolveSafeMaxIssues(maxIssues: number): number {
	return typeof maxIssues === 'number' && Number.isFinite(maxIssues) && maxIssues >= 1
		? Math.floor(maxIssues)
		: DEFAULT_MAX_ISSUES;
}

function isAllowedIssuePath(path: string): boolean {
	if (!path || path === '$form') {
		return true;
	}
	return parseDotPath(path).length > 0;
}

export function normalizeSafeIssuePath(path: string): string {
	if (!path || path === '$form') {
		return '$form';
	}
	return parseDotPath(path).length > 0 ? path : '$form';
}

/**
 * Sanea una lista externa de issues (`SvexIssue[]`) bloqueando claves prohibidas (`__proto__`,
 * `constructor`, `prototype`), validando mensajes y acotando la cantidad máxima a `maxIssues`.
 */
export function sanitizeIssueList(
	rawIssues: ReadonlyArray<SvexIssue>,
	maxIssues = DEFAULT_MAX_ISSUES
): SvexIssue[] {
	if (!Array.isArray(rawIssues) || rawIssues.length === 0) {
		return [];
	}
	const safeMax = resolveSafeMaxIssues(maxIssues);
	const out: SvexIssue[] = [];
	const limit = Math.min(rawIssues.length, safeMax);
	for (let i = 0; i < limit; i++) {
		const item: unknown = rawIssues[i];
		if (!isPlainRecord(item) || typeof item.message !== 'string' || item.message.length === 0) {
			continue;
		}
		const rawPath = typeof item.path === 'string' ? item.path : '$form';
		if (!isAllowedIssuePath(rawPath)) {
			continue;
		}
		out.push({
			path: rawPath === '' ? '$form' : rawPath,
			message: item.message
		});
	}
	return out;
}

export function normalizeFailInput(
	first: SvexFailInput,
	second?: string,
	maxIssues = DEFAULT_MAX_ISSUES
): SvexIssue[] {
	const safeMax = resolveSafeMaxIssues(maxIssues);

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
				if (!isAllowedIssuePath(rawPath)) {
					continue;
				}
				normalized.push({ path: rawPath === '' ? '$form' : rawPath, message: issue.message });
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
