import type { SvexMessageMeta, SvexMessagePayload, SvexMessageType } from '../shared/protocol.js';

export type SvexMsgOptions<
	TData = undefined,
	TMeta extends Record<string, unknown> = SvexMessageMeta
> = {
	type: SvexMessageType;
	text: string;
	data?: TData;
	meta?: TMeta;
};

/**
 * Crea un mensaje estructurado `__svex: 'message'` para retornar desde una mutation de Convex.
 * Recuerda: `return svexMsg(...)` **confirma (commit)** la transacción.
 */
export function svexMsg(text: string): SvexMessagePayload<undefined>;
export function svexMsg<TData = undefined>(
	type: SvexMessageType,
	text: string,
	data?: TData
): SvexMessagePayload<TData>;
export function svexMsg<TData = undefined, TMeta extends Record<string, unknown> = SvexMessageMeta>(
	options: SvexMsgOptions<TData, TMeta>
): SvexMessagePayload<TData, TMeta>;
export function svexMsg(
	typeOrTextOrOptions: string | SvexMsgOptions<unknown, Record<string, unknown>>,
	text?: string,
	data?: unknown
): SvexMessagePayload<unknown, Record<string, unknown>> {
	if (typeof typeOrTextOrOptions === 'object' && typeOrTextOrOptions !== null) {
		const payload: SvexMessagePayload<unknown, Record<string, unknown>> = {
			__svex: 'message',
			type: typeOrTextOrOptions.type,
			text: typeOrTextOrOptions.text
		};
		if (typeOrTextOrOptions.data !== undefined) {
			payload.data = typeOrTextOrOptions.data;
		}
		if (typeOrTextOrOptions.meta !== undefined) {
			payload.meta = typeOrTextOrOptions.meta;
		}
		return payload;
	}

	if (text === undefined) {
		return {
			__svex: 'message',
			type: 'success',
			text: typeOrTextOrOptions
		};
	}

	const payload: SvexMessagePayload<unknown, Record<string, unknown>> = {
		__svex: 'message',
		type: typeOrTextOrOptions as SvexMessageType,
		text
	};
	if (data !== undefined) {
		payload.data = data;
	}
	return payload;
}
