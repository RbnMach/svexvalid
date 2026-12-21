import { ConvexError } from 'convex/values';
import { normalizeFailInput } from '../shared/fail.js';
import type {
	SvexFailInput,
	SvexFailRecord,
	SvexIssue,
	SvexValidationPayload
} from '../shared/protocol.js';

export { normalizeFailInput, normalizeSafeIssuePath } from '../shared/fail.js';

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
