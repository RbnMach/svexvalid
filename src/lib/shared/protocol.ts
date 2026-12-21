import type { SvexRegister as ConvexSvexRegister } from '../convex/index.js';

export type SvexIssue = {
	/** Nombre del campo (soporta rutas anidadas con punto, ej. `'direccion.calle'`, o `'$form'` para errores globales). */
	path: string;
	message: string;
};

export type SvexValidationPayload = {
	__svex: 'validation';
	issues: SvexIssue[];
};

/** Mapa `{ campo: 'Mensaje de error' }` para enviar errores personalizados a varios campos a la vez (acepta `'$form'` y rutas con punto). */
export type SvexFailRecord = Readonly<Record<string, string | undefined>>;

export type SvexFailInput = string | SvexFailRecord | ReadonlyArray<SvexIssue>;

export type SvexDefaultMessageType = 'success' | 'info' | 'warning' | 'error';

export type SvexMessageType = ConvexSvexRegister extends { messageType: infer T extends string }
	? T
	: SvexDefaultMessageType;

export type SvexMessageMeta = ConvexSvexRegister extends {
	messageMeta: infer M extends Record<string, unknown>;
}
	? M
	: Record<string, unknown>;

export type SvexMessagePayload<
	TData = undefined,
	TMeta extends Record<string, unknown> = SvexMessageMeta,
	TType extends string = SvexMessageType
> = {
	__svex: 'message';
	type: TType;
	text: string;
	data?: TData;
	/** Metadatos libres para cualquier librería de toasts (`description`, `duration`, `title`, `icon`, etc.). */
	meta?: TMeta;
};

export type SvexFileMetadata = {
	size: number;
	contentType?: string;
	/** Marca de tiempo de creación en Convex (`_storage._creationTime`), si está disponible. */
	creationTime?: number;
	/** Checksum SHA-256 en hex entregado por Convex (`_storage.sha256`), si está disponible. */
	sha256?: string;
};

const FORBIDDEN_PROTOCOL_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Comprueba que el valor sea un objeto plano (`Object.prototype` o `null`),
 * excluyendo `Date`, `File`, `Blob`, `RegExp`, `Map`, `Set` y clases custom.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (!isPlainRecord(value)) {
		return false;
	}
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function hasForbiddenPathSegment(path: string): boolean {
	if (!path) return false;
	for (const seg of path.split('.')) {
		if (FORBIDDEN_PROTOCOL_KEYS.has(seg)) {
			return true;
		}
	}
	return false;
}

export function isSvexValidationError(value: unknown): value is SvexValidationPayload {
	if (!isPlainObject(value) || value.__svex !== 'validation') {
		return false;
	}
	if (!Array.isArray(value.issues)) {
		return false;
	}
	for (const issue of value.issues) {
		if (
			!isPlainObject(issue) ||
			typeof issue.path !== 'string' ||
			typeof issue.message !== 'string' ||
			hasForbiddenPathSegment(issue.path)
		) {
			return false;
		}
	}
	return true;
}

export function isSvexMessage(value: unknown): value is SvexMessagePayload<unknown> {
	if (!isPlainObject(value) || value.__svex !== 'message') {
		return false;
	}
	if (typeof value.type !== 'string' || value.type.length === 0) {
		return false;
	}
	if (typeof value.text !== 'string') {
		return false;
	}
	if (value.meta !== undefined && !isPlainObject(value.meta)) {
		return false;
	}
	return true;
}
