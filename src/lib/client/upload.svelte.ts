import { normalizeMimeType } from '../shared/mime.js';
import { isForbiddenPathKey } from '../shared/path.js';
import { isPlainRecord } from '../shared/protocol.js';
import { createConvexClientResolver, getSvexValidConfig } from './config.svelte.js';
import { isValidUploadUrl } from './dom.js';
import type {
	SvexConvexClient,
	SvexExtraValue,
	SvexRegisterUploadMutationRef,
	SvexUploadController,
	SvexUploadOptions,
	SvexUploadProgress,
	SvexUploadSource
} from './types.js';

/**
 * Resuelve un objeto de argumentos opcional (estático o getter reactivo `() => ({ ... })`),
 * filtrando claves peligrosas (`__proto__`, `constructor`, `prototype`) y propiedades `undefined`.
 */
export function resolveSafeArgsRecord(
	localSource?: SvexExtraValue<Record<string, unknown>>,
	globalSource?: SvexExtraValue<Record<string, unknown>>
): Record<string, unknown> {
	const chosen = localSource !== undefined ? localSource : globalSource;
	const resolved = typeof chosen === 'function' ? chosen() : chosen;
	const out: Record<string, unknown> = {};
	if (!resolved || typeof resolved !== 'object') {
		return out;
	}
	for (const [k, v] of Object.entries(resolved)) {
		if (isForbiddenPathKey(k) || v === undefined) continue;
		out[k] = v;
	}
	return out;
}

/**
 * Calcula el digest SHA-256 en hexadecimal minúscula de un `File` usando Web Crypto API,
 * listo para enviar junto con `expectedSha256` a `svexValid` en Convex.
 */
export async function computeFileSha256(file: File): Promise<string> {
	if (typeof crypto === 'undefined' || !crypto.subtle) {
		throw new Error('Web Crypto API (crypto.subtle) no está disponible en este entorno');
	}
	const buffer = await file.arrayBuffer();
	const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
	const bytes = new Uint8Array(hashBuffer);
	let hex = '';
	for (let i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, '0');
	}
	return hex;
}

export function createZeroProgress(total = 0): SvexUploadProgress {
	return {
		percent: 0,
		loaded: 0,
		total,
		remaining: total
	};
}

export function computeProgress(loaded: number, total: number): SvexUploadProgress {
	const safeTotal = Math.max(0, total);
	const safeLoaded = Math.min(safeTotal || loaded, Math.max(0, loaded));
	const percent = safeTotal > 0 ? Math.min(100, Math.round((safeLoaded / safeTotal) * 100)) : 0;
	return {
		percent,
		loaded: safeLoaded,
		total: safeTotal,
		remaining: Math.max(0, safeTotal - safeLoaded)
	};
}

function isSafeStorageId(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > 2048 || trimmed !== value) {
		return false;
	}
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
			return false;
		}
	}
	return true;
}

function isAbortError(error: unknown): boolean {
	return (
		error instanceof Error && (error.name === 'AbortError' || error.message === 'Subida cancelada')
	);
}

/**
 * Sube un único archivo a una URL de Convex Storage usando `XMLHttpRequest`
 * para reportar progreso real (`percent`, `loaded`, `total`, `remaining`) y soportar `AbortSignal`.
 */
export function uploadFileWithXhr(
	uploadUrl: string,
	file: File,
	options: {
		signal: AbortSignal;
		timeoutMs?: number;
		onProgress?: (progress: SvexUploadProgress) => void;
	}
): Promise<string> {
	if (!isValidUploadUrl(uploadUrl)) {
		return Promise.reject(new Error('URL de subida inválida o no segura'));
	}

	return new Promise<string>((resolve, reject) => {
		if (options.signal.aborted) {
			const abortErr = new Error('Subida cancelada');
			abortErr.name = 'AbortError';
			reject(abortErr);
			return;
		}

		const xhr = new XMLHttpRequest();
		const totalBytes = file.size;

		const cleanup = () => {
			options.signal.removeEventListener('abort', handleAbort);
		};

		const handleAbort = () => {
			xhr.abort();
		};

		options.signal.addEventListener('abort', handleAbort, { once: true });

		xhr.upload.addEventListener('progress', (event) => {
			const total = event.lengthComputable && event.total > 0 ? event.total : totalBytes;
			options.onProgress?.(computeProgress(event.loaded, total));
		});

		xhr.addEventListener('load', () => {
			cleanup();
			if (xhr.status < 200 || xhr.status >= 300) {
				reject(new Error(`Error al subir archivo (HTTP ${xhr.status})`));
				return;
			}

			try {
				const parsed: unknown = JSON.parse(xhr.responseText);
				if (!isPlainRecord(parsed) || !isSafeStorageId(parsed.storageId)) {
					reject(new Error('Respuesta inválida del servidor de almacenamiento'));
					return;
				}
				options.onProgress?.(computeProgress(totalBytes, totalBytes));
				resolve(parsed.storageId);
			} catch {
				reject(new Error('No se pudo leer la respuesta JSON de subida'));
			}
		});

		xhr.addEventListener('error', () => {
			cleanup();
			reject(new Error('Error de red durante la subida del archivo'));
		});

		xhr.addEventListener('timeout', () => {
			cleanup();
			reject(new Error('Tiempo de espera agotado al subir el archivo'));
		});

		xhr.addEventListener('abort', () => {
			cleanup();
			const abortErr = new Error('Subida cancelada');
			abortErr.name = 'AbortError';
			reject(abortErr);
		});

		if (
			options.timeoutMs !== undefined &&
			Number.isFinite(options.timeoutMs) &&
			options.timeoutMs > 0
		) {
			xhr.timeout = Math.floor(options.timeoutMs);
		}

		xhr.open('POST', uploadUrl, true);
		const safeContentType = normalizeMimeType(file.type) || 'application/octet-stream';
		xhr.setRequestHeader('Content-Type', safeContentType);
		xhr.send(file);
	});
}

/**
 * Registra un `storageId` recién subido invocando `registerUpload` (local o global) si está configurado.
 */
export async function registerUploadedFile(
	localRef: SvexRegisterUploadMutationRef | false | undefined,
	globalRef: SvexRegisterUploadMutationRef | undefined,
	storageId: string,
	purpose: string | undefined,
	getClient: () => SvexConvexClient,
	filename?: string,
	extraRegisterArgs?: Record<string, unknown>
): Promise<void> {
	if (localRef === false) return;
	const target = localRef ?? globalRef;
	if (!target) return;
	const client = getClient();
	const payload: Record<string, unknown> = {
		...(extraRegisterArgs ?? {}),
		storageId
	};
	if (purpose !== undefined) payload.purpose = purpose;
	if (filename !== undefined && filename.length > 0) payload.filename = filename;
	await client.mutation(target, payload);
}

/**
 * Ejecuta la subida de un único `File` usando una `FunctionReference` de Convex Storage
 * o un adaptador custom `(file, ctx) => Promise<string>`.
 */
export async function executeUploadSource(
	source: SvexUploadSource,
	file: File,
	params: {
		getClient: () => SvexConvexClient;
		fieldName?: string;
		signal: AbortSignal;
		timeoutMs?: number;
		uploadArgs?: Record<string, unknown>;
		onProgress: (progress: SvexUploadProgress) => void;
	}
): Promise<string> {
	if (typeof source === 'function') {
		const storageId = await source(file, {
			fieldName: params.fieldName,
			signal: params.signal,
			onProgress: params.onProgress
		});
		if (!isSafeStorageId(storageId)) {
			throw new Error('El adaptador de subida no devolvió un storageId válido');
		}
		return storageId;
	}

	// Flujo nativo de Convex Storage: generarUrlSubida(uploadArgs) -> XHR POST con Content-Type
	const client = params.getClient();
	const uploadUrl = await client.mutation(source, params.uploadArgs ?? {});
	return await uploadFileWithXhr(uploadUrl, file, {
		signal: params.signal,
		timeoutMs: params.timeoutMs,
		onProgress: params.onProgress
	});
}

/**
 * Primitiva standalone de subida de archivos con progreso en % y bytes (`percent`, `loaded`, `total`, `remaining`),
 * concurrencia acotada y cancelación (`abort()`).
 */
export function svexUpload(
	source: SvexUploadSource,
	options?: SvexUploadOptions
): SvexUploadController {
	const getClient = createConvexClientResolver(options?.client);

	let uploading = $state(false);
	let progress = $state<SvexUploadProgress>(createZeroProgress(0));
	let error = $state<string | null>(null);
	let activeController: AbortController | null = null;

	function resolveConcurrency(): number {
		const val = options?.concurrency ?? getSvexValidConfig().uploadConcurrency;
		if (!Number.isFinite(val)) return 4;
		return Math.max(1, Math.min(16, Math.floor(val)));
	}

	function resolveTimeoutMs(): number | undefined {
		const raw = options?.timeoutMs ?? getSvexValidConfig().uploadTimeoutMs;
		return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
	}

	async function send(file: File, fieldName?: string): Promise<string> {
		const [storageId] = await sendMany([file], fieldName);
		return storageId;
	}

	async function sendMany(files: ReadonlyArray<File>, fieldName?: string): Promise<string[]> {
		if (files.length === 0) {
			return [];
		}

		// Cancela cualquier subida anterior en este controlador
		if (activeController) {
			activeController.abort();
		}

		const controller = new AbortController();
		activeController = controller;
		uploading = true;
		error = null;

		const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
		const loadedPerFile = new Array<number>(files.length).fill(0);
		const results = new Array<string>(files.length);
		const uploadedIds: string[] = [];

		progress = createZeroProgress(totalBytes);

		const updateAggregateProgress = () => {
			if (activeController !== controller) return;
			let sumLoaded = 0;
			for (let i = 0; i < loadedPerFile.length; i++) {
				sumLoaded += loadedPerFile[i];
			}
			progress = computeProgress(sumLoaded, totalBytes);
		};

		const concurrency = Math.min(resolveConcurrency(), files.length);
		const timeoutMs = resolveTimeoutMs();
		let nextIndex = 0;
		let firstError: Error | null = null;

		const worker = async () => {
			while (!firstError && !controller.signal.aborted) {
				const idx = nextIndex++;
				if (idx >= files.length) break;

				const file = files[idx];
				try {
					const cfg = getSvexValidConfig();
					const uploadArgs = resolveSafeArgsRecord(options?.uploadArgs, cfg.uploadArgs);
					const storageId = await executeUploadSource(source, file, {
						getClient,
						fieldName,
						signal: controller.signal,
						timeoutMs,
						uploadArgs,
						onProgress(p) {
							loadedPerFile[idx] = Math.min(file.size, p.loaded);
							updateAggregateProgress();
						}
					});
					loadedPerFile[idx] = file.size;
					updateAggregateProgress();
					results[idx] = storageId;
					uploadedIds.push(storageId);
					const shouldSendFilename = options?.sendUploadFilename ?? cfg.sendUploadFilename ?? false;
					const registerUploadArgs = resolveSafeArgsRecord(
						options?.registerUploadArgs,
						cfg.registerUploadArgs
					);
					await registerUploadedFile(
						options?.registerUpload,
						cfg.registerUpload,
						storageId,
						options?.uploadPurpose,
						getClient,
						shouldSendFilename ? file.name : undefined,
						registerUploadArgs
					);
					if (!controller.signal.aborted && options?.onFileUploaded) {
						await options.onFileUploaded(storageId, file, fieldName);
					}
				} catch (err) {
					const normalized = err instanceof Error ? err : new Error('Error al subir archivo');
					if (!firstError) {
						firstError = normalized;
						controller.abort();
					}
					break;
				}
			}
		};

		try {
			await Promise.all(Array.from({ length: concurrency }, () => worker()));

			if (firstError !== null) {
				const errToThrow: Error = firstError;
				throw errToThrow;
			}
			if (controller.signal.aborted) {
				const abortErr = new Error('Subida cancelada');
				abortErr.name = 'AbortError';
				throw abortErr;
			}

			if (activeController === controller) {
				progress = computeProgress(totalBytes, totalBytes);
			}
			return results;
		} catch (err) {
			const normalized = err instanceof Error ? err : new Error('Error al subir archivo');
			if (activeController === controller) {
				error = normalized.message;
			}
			if (uploadedIds.length > 0 && options?.onUploadRollback) {
				try {
					await options.onUploadRollback([...uploadedIds]);
				} catch {
					// Evita ocultar el error principal de subida
				}
			}
			if (activeController === controller && !isAbortError(normalized)) {
				options?.onError?.(normalized);
			}
			throw normalized;
		} finally {
			if (activeController === controller) {
				activeController = null;
				uploading = false;
			}
		}
	}

	function abort(): void {
		if (activeController) {
			activeController.abort();
		}
	}

	function reset(): void {
		abort();
		activeController = null;
		uploading = false;
		progress = createZeroProgress(0);
		error = null;
	}

	return {
		get uploading() {
			return uploading;
		},
		get progress() {
			return progress;
		},
		get error() {
			return error;
		},
		send,
		sendMany,
		abort,
		reset
	};
}
