import { isForbiddenPathKey, MAX_PATH_DEPTH, MAX_TRAVERSAL_NODES } from './path.js';
import { isPlainObject } from './protocol.js';

export type SvexSanitizeOptions = {
	/** Normalización Unicode (default: `'NFC'`; pasa `false` para desactivar). */
	normalize?: 'NFC' | 'NFKC' | false;
	/** Elimina bytes nulos `\u0000` (default: `true`). */
	stripNullBytes?: boolean;
	/** Elimina caracteres de control ASCII C0 y Unicode C1 peligrosos (default: `true`). */
	stripControlChars?: boolean;
	/** Preserva saltos de línea `\n`, `\r` y tabulaciones `\t` al limpiar control chars (default: `true`). */
	preserveNewlines?: boolean;
	/** Elimina caracteres Unicode BiDi override/embedding usados en spoofing visual (default: `true`). */
	stripBidiControls?: boolean;
	/** Aplica `.trim()` al resultado (default: `false`). */
	trim?: boolean;
};

// Caracteres Unicode BiDi (Trojan Source / spoofing de extensiones):
// U+061C, U+200E, U+200F, U+202A-U+202E, U+2066-U+2069
const BIDI_CONTROL_REGEX = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Nombres de dispositivos reservados en Windows (CON, PRN, AUX, NUL, COM0-9, LPT0-9, incluso con espacios antes del punto)
const WINDOWS_RESERVED_FILENAME_REGEX = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\s*\.|$)/i;

/**
 * Sanea una cadena de texto eliminando bytes nulos, caracteres de control C0/C1 y overrides BiDi
 * sin alterar emojis ni acentos legítimos.
 */
export function svexSanitizeText(input: string, options?: SvexSanitizeOptions): string {
	const stripNull = options?.stripNullBytes !== false;
	const stripControl = options?.stripControlChars !== false;
	const preserveNewlines = options?.preserveNewlines !== false;
	const stripBidi = options?.stripBidiControls !== false;
	const normalizeMode = options?.normalize === undefined ? 'NFC' : options.normalize;

	let out = input;

	// Normalizar antes de filtrar control/BiDi garantiza que NFKC nunca reintroduzca caracteres prohibidos
	if (normalizeMode) {
		out = out.normalize(normalizeMode);
	}

	if (stripNull) {
		out = out.replaceAll('\u0000', '');
	}

	if (stripControl) {
		let cleaned = '';
		for (let i = 0; i < out.length; i++) {
			const code = out.charCodeAt(i);
			if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
				if (preserveNewlines && (code === 0x09 || code === 0x0a || code === 0x0d)) {
					cleaned += out[i];
				}
				continue;
			}
			cleaned += out[i];
		}
		out = cleaned;
	}

	if (stripBidi) {
		out = out.replace(BIDI_CONTROL_REGEX, '');
	}

	if (options?.trim) {
		out = out.trim();
	}

	return out;
}

// Caracteres invisibles / separadores Unicode que pueden enmascarar extensiones o dispositivos en nombres de archivo
const INVISIBLE_FILENAME_CHARS_REGEX = /[\u200B-\u200D\u2028\u2029\uFEFF]/g;

/**
 * Sanea un nombre de archivo para uso seguro en UI, sistemas de archivos y cabeceras HTTP `Content-Disposition`
 * (normaliza NFKC contra barras/puntos fullwidth, bloquea path traversal `../`, `'dir/ ..'`, separadores `/` `\`,
 * CRLF, comillas, caracteres invisibles, dispositivos Windows y BiDi overrides).
 */
export function svexSanitizeFilename(filename: string, fallback = 'archivo'): string {
	const cleaned = svexSanitizeText(filename, {
		normalize: 'NFKC',
		stripNullBytes: true,
		stripControlChars: true,
		preserveNewlines: false,
		stripBidiControls: true,
		trim: true
	}).replace(INVISIBLE_FILENAME_CHARS_REGEX, '');

	// Toma solo el último segmento de ruta para neutralizar path traversal (`../../...` y fullwidth `．．／`)
	const basename = (cleaned.split(/[/\\]+/).pop() ?? '').trim();
	let safe = basename
		.replace(/\.\.+/g, '.')
		.replace(/["';<>:|?*]/g, '')
		.replace(/^[.\s]+/, '')
		.replace(/[.\s]+$/, '')
		.slice(0, 180)
		.replace(/[.\s]+$/, '')
		.trim();

	if (safe.length === 0 || safe === '.' || safe === '..') {
		return fallback === 'archivo' ? 'archivo' : svexSanitizeFilename(fallback, 'archivo');
	}

	if (WINDOWS_RESERVED_FILENAME_REGEX.test(safe)) {
		safe = `_${safe}`.slice(0, 180).replace(/[.\s]+$/, '');
	}

	return safe;
}

function sanitizeDeepInternal<T>(
	value: T,
	options: SvexSanitizeOptions | undefined,
	depth: number,
	ancestors: WeakSet<object>,
	budget: { count: number }
): T {
	if (value === null || value === undefined) {
		return value;
	}

	// Sanear SIEMPRE cadenas, incluso a profundidades mayores a MAX_PATH_DEPTH
	if (typeof value === 'string') {
		return svexSanitizeText(value, options) as unknown as T;
	}

	if (typeof value !== 'object') {
		return value;
	}

	if (depth > MAX_PATH_DEPTH || budget.count >= MAX_TRAVERSAL_NODES) {
		if (Array.isArray(value)) {
			return [] as unknown as T;
		}
		if (isPlainObject(value)) {
			return {} as unknown as T;
		}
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
			const sanitized: unknown[] = value.map((item: unknown) =>
				sanitizeDeepInternal(item, options, depth + 1, ancestors, budget)
			);
			return sanitized as unknown as T;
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
			out[k] = sanitizeDeepInternal(v, options, depth + 1, ancestors, budget);
		}
		return out as T;
	} finally {
		ancestors.delete(objRef);
	}
}

/**
 * Sanea recursivamente todos los valores `string` en objetos planos y arrays,
 * preservando `File`, `Blob`, `Date`, `RegExp` y bloqueando prototype pollution, ciclos y DAG DoS.
 */
export function svexSanitizeDeep<T>(value: T, options?: SvexSanitizeOptions, depth = 0): T {
	return sanitizeDeepInternal(value, options, depth, new WeakSet<object>(), { count: 0 });
}

/**
 * Comparación en tiempo constante de dos hashes hexadecimales (ej. SHA-256).
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
	const normA = a.trim().toLowerCase();
	const normB = b.trim().toLowerCase();
	if (!/^[0-9a-f]+$/.test(normA) || !/^[0-9a-f]+$/.test(normB)) {
		return false;
	}
	if (normA.length !== normB.length) {
		return false;
	}
	let diff = 0;
	for (let i = 0; i < normA.length; i++) {
		diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
	}
	return diff === 0;
}

function decodeSha256ToBytes(digest: string): Uint8Array | null {
	const trimmed = digest.trim();

	// 1. Formato hexadecimal (64 caracteres hex -> 32 bytes)
	if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
		const bytes = new Uint8Array(32);
		for (let i = 0; i < 32; i++) {
			bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
		}
		return bytes;
	}

	// 2. Formato Base64 estándar o URL-safe (usado por Convex `_storage.sha256`, exacto 43 chars + '=' opcional -> 32 bytes)
	if (/^[A-Za-z0-9+/_-]{43}=?$/.test(trimmed)) {
		const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
		const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
		try {
			const binary = atob(padded);
			if (binary.length !== 32) return null;
			const bytes = new Uint8Array(32);
			for (let i = 0; i < 32; i++) {
				bytes[i] = binary.charCodeAt(i);
			}
			return bytes;
		} catch {
			return null;
		}
	}

	return null;
}

/**
 * Compara en tiempo constante dos digests SHA-256 aceptando indistintamente
 * formato hexadecimal (Web Crypto) y Base64 (Convex `_storage.sha256`).
 */
export function timingSafeEqualSha256(a: string, b: string): boolean {
	const bytesA = decodeSha256ToBytes(a);
	const bytesB = decodeSha256ToBytes(b);
	if (!bytesA || !bytesB) {
		return false;
	}
	let diff = 0;
	for (let i = 0; i < 32; i++) {
		diff |= bytesA[i] ^ bytesB[i];
	}
	return diff === 0;
}
