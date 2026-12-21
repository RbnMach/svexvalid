import { ConvexError } from 'convex/values';
import { getConvexClient, useConvexClient } from 'convex-svelte';
import {
	isPlainRecord,
	isSvexMessage,
	isSvexValidationError,
	type SvexValidationPayload
} from '../shared/protocol.js';
import type {
	SvexClientMessage,
	SvexConvexClient,
	SvexGlobalConfig,
	SvexValidateMode
} from './types.js';

export type ResolvedSvexGlobalConfig = {
	validateOn: SvexValidateMode;
	debounce: number;
	autoFocusOnError: boolean;
	upload?: SvexGlobalConfig['upload'];
	uploadArgs?: SvexGlobalConfig['uploadArgs'];
	registerUpload?: SvexGlobalConfig['registerUpload'];
	registerUploadArgs?: SvexGlobalConfig['registerUploadArgs'];
	sendUploadFilename?: boolean;
	uploadConcurrency: number;
	uploadTimeoutMs?: number;
	client?: SvexConvexClient;
	serverErrorType: NonNullable<SvexGlobalConfig['serverErrorType']>;
	mapServerError?: SvexGlobalConfig['mapServerError'];
	onMessage?: SvexGlobalConfig['onMessage'];
	onSuccess?: SvexGlobalConfig['onSuccess'];
	onError?: SvexGlobalConfig['onError'];
};

function createDefaultConfig(): ResolvedSvexGlobalConfig {
	return {
		validateOn: 'auto',
		debounce: 300,
		autoFocusOnError: true,
		uploadConcurrency: 4,
		serverErrorType: 'error'
	};
}

let globalConfig: ResolvedSvexGlobalConfig = createDefaultConfig();

/**
 * Configuración global 100 % opcional de `svexvalid` (se llama usualmente una vez en `+layout.svelte`).
 * Cualquier opción pasada directamente en `svexValid`, `svexUpload` o `svexMutation` siempre sobrescribe a la global.
 */
export function configureSvexValid(config: SvexGlobalConfig): void {
	const next: ResolvedSvexGlobalConfig = { ...globalConfig, ...config };
	if (!next.validateOn) next.validateOn = globalConfig.validateOn;
	if (typeof next.debounce !== 'number') next.debounce = globalConfig.debounce;
	if (typeof next.autoFocusOnError !== 'boolean') {
		next.autoFocusOnError = globalConfig.autoFocusOnError;
	}
	if (typeof next.uploadConcurrency !== 'number') {
		next.uploadConcurrency = globalConfig.uploadConcurrency;
	}
	if (!next.serverErrorType) next.serverErrorType = globalConfig.serverErrorType;
	globalConfig = next;
}

export function getSvexValidConfig(): ResolvedSvexGlobalConfig {
	return globalConfig;
}

/**
 * Restablece la configuración global a sus valores por defecto (útil en tests).
 */
export function resetSvexValidConfig(): void {
	globalConfig = createDefaultConfig();
}

/**
 * Captura el `ConvexClient` durante la inicialización del componente (si existe en Svelte context)
 * con fallback al cliente explícito, global o al singleton `getConvexClient()` de `convex-svelte`.
 */
export function createConvexClientResolver(
	explicitClient?: SvexConvexClient
): () => SvexConvexClient {
	let contextClient: SvexConvexClient | undefined;
	if (!explicitClient) {
		try {
			contextClient = useConvexClient();
		} catch {
			// Fuera de inicialización de componente o antes de setupConvex(); se resolverá en tiempo de llamada
		}
	}

	return () => {
		if (explicitClient) return explicitClient;
		if (contextClient) return contextClient;
		if (globalConfig.client) return globalConfig.client;
		return getConvexClient();
	};
}

export type ParsedServerError =
	| { kind: 'validation'; payload: SvexValidationPayload }
	| { kind: 'message'; message: SvexClientMessage }
	| { kind: 'server'; message: SvexClientMessage; data: unknown; raw: unknown };

function readConvexErrorData(error: unknown): { hasData: boolean; data: unknown } {
	if (isSvexValidationError(error)) {
		return { hasData: true, data: error };
	}
	if (error instanceof ConvexError) {
		return { hasData: true, data: error.data };
	}
	if (
		isPlainRecord(error) &&
		'data' in error &&
		(error.name === 'ConvexError' || isSvexValidationError(error.data) || isSvexMessage(error.data))
	) {
		return { hasData: true, data: error.data };
	}
	return { hasData: false, data: undefined };
}

export function parseServerError(
	error: unknown,
	config: ResolvedSvexGlobalConfig
): ParsedServerError {
	const { hasData, data } = readConvexErrorData(error);

	if (hasData) {
		if (isSvexValidationError(data)) {
			return { kind: 'validation', payload: data };
		}
		if (isSvexMessage(data)) {
			return {
				kind: 'message',
				message: {
					type: data.type,
					text: data.text,
					data: data.data,
					meta: data.meta
				}
			};
		}
		if (typeof data === 'string' && data.trim().length > 0) {
			return {
				kind: 'server',
				message: { type: config.serverErrorType, text: data },
				data,
				raw: error
			};
		}
		if (isPlainRecord(data) && typeof data.message === 'string' && data.message.trim().length > 0) {
			return {
				kind: 'server',
				message: { type: config.serverErrorType, text: data.message, data },
				data,
				raw: error
			};
		}
	}

	const errObj = error instanceof Error ? error : new Error('Error inesperado del servidor');
	if (config.mapServerError) {
		return {
			kind: 'server',
			message: config.mapServerError(errObj),
			data: hasData ? data : undefined,
			raw: error
		};
	}

	const safeText =
		error instanceof ConvexError
			? error.message || 'Error en la operación'
			: error instanceof Error && error.message
				? error.message
				: 'Error inesperado del servidor';

	return {
		kind: 'server',
		message: { type: config.serverErrorType, text: safeText },
		data: hasData ? data : undefined,
		raw: error
	};
}
