import { v, type GenericValidator } from 'convex/values';

/**
 * Validador `returns` de Convex para payloads `{ __svex: 'validation', issues }`.
 */
export const svexValidationReturn = v.object({
	__svex: v.literal('validation'),
	issues: v.array(v.object({ path: v.string(), message: v.string() }))
});

/**
 * Crea un validador `returns` de Convex para payloads `{ __svex: 'message', type, text, data? }`.
 */
export function svexMessageReturn<TData extends GenericValidator>(dataValidator: TData) {
	return v.object({
		__svex: v.literal('message'),
		type: v.string(),
		text: v.string(),
		data: v.optional(dataValidator)
	});
}

/**
 * Validador `returns` sin campo `data` para `svexMsg('success', '...')`.
 */
export const svexSimpleMessageReturn = v.object({
	__svex: v.literal('message'),
	type: v.string(),
	text: v.string()
});

/**
 * Validador `returns` de Convex para `svexPurgeOrphanUploads(ctx, args)`.
 */
export const svexPurgeOrphansReturn = v.object({
	purgedCount: v.number(),
	storageIds: v.array(v.string())
});

/**
 * Validador `returns` unificado para mutations que usan `svexCheck(ctx, ...)` + `svexMsg(...)`:
 * `returns: svexReturn(v.object({ id: v.id('productos') }))` o `returns: svexReturn()`.
 */
export function svexReturn(): ReturnType<
	typeof v.union<[typeof svexValidationReturn, typeof svexSimpleMessageReturn]>
>;
export function svexReturn<TData extends GenericValidator>(
	dataValidator: TData
): ReturnType<
	typeof v.union<[typeof svexValidationReturn, ReturnType<typeof svexMessageReturn<TData>>]>
>;
export function svexReturn<TData extends GenericValidator>(dataValidator?: TData) {
	if (dataValidator) {
		return v.union(svexValidationReturn, svexMessageReturn(dataValidator));
	}
	return v.union(svexValidationReturn, svexSimpleMessageReturn);
}
