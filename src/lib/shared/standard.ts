import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { SvexIssue } from './protocol.js';
import { formatPath } from './path.js';

export const DEFAULT_MAX_ISSUES = 200;

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
	if (typeof value !== 'object' || value === null || !('~standard' in value)) {
		return false;
	}
	const std = (value as { '~standard'?: unknown })['~standard'];
	return (
		typeof std === 'object' &&
		std !== null &&
		(std as { version?: unknown }).version === 1 &&
		typeof (std as { validate?: unknown }).validate === 'function'
	);
}

/**
 * Normaliza los issues devueltos por cualquier validador Standard Schema v1
 * (Zod v3.24+/v4+, Valibot v1+, ArkType v2+, etc.) al contrato plano `SvexIssue[]`.
 */
export function extractStandardIssues(
	issues: ReadonlyArray<StandardSchemaV1.Issue>,
	maxIssues = DEFAULT_MAX_ISSUES
): SvexIssue[] {
	if (issues.length === 0) {
		return [];
	}
	const safeMax =
		typeof maxIssues === 'number' && Number.isFinite(maxIssues) && maxIssues >= 1
			? Math.floor(maxIssues)
			: DEFAULT_MAX_ISSUES;
	const limit = Math.min(issues.length, safeMax);
	const result: SvexIssue[] = [];

	for (let i = 0; i < limit; i++) {
		const issue = issues[i];
		result.push({
			path: formatPath(issue.path),
			message: typeof issue.message === 'string' ? issue.message : 'Error de validación'
		});
	}

	return result;
}

/**
 * Infiere el tipo de entrada de un `StandardSchemaV1` con soporte para `z.coerce.*` de Zod v4:
 * si `unknown extends In` (a nivel raíz o por propiedad), utiliza el tipo de salida `Out`.
 */
export type ResolveSchemaInput<Schema extends StandardSchemaV1> =
	StandardSchemaV1.InferInput<Schema> extends infer In
		? StandardSchemaV1.InferOutput<Schema> extends infer Out
			? unknown extends In
				? Out
				: In extends Record<string, unknown>
					? {
							[K in keyof In]: unknown extends In[K]
								? K extends keyof Out
									? Out[K]
									: In[K]
								: In[K];
						}
					: In
			: never
		: never;

export type InferSvexOutput<Schema extends StandardSchemaV1> = StandardSchemaV1.InferOutput<Schema>;
