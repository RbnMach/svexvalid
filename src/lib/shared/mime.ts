export const SNIFF_HEADER_BYTES = 4096;

const DANGEROUS_WEB_MIMES = new Set<string>([
	'text/html',
	'application/xhtml+xml',
	'image/svg+xml',
	'image/svg',
	'text/javascript',
	'application/javascript',
	'application/x-javascript',
	'text/ecmascript',
	'application/ecmascript',
	'application/mjs',
	'text/xml',
	'application/xml',
	'text/xsl',
	'application/xslt+xml',
	'application/mathml+xml',
	'application/rdf+xml',
	'application/rss+xml',
	'application/atom+xml',
	'text/css',
	'multipart/x-mixed-replace',
	'text/cache-manifest',
	'application/x-shockwave-flash',
	'application/x-httpd-php'
]);

const SNIFFABLE_BINARY_MIMES = new Set<string>([
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/avif',
	'image/bmp',
	'image/x-icon',
	'image/tiff',
	'application/pdf',
	'application/zip',
	'application/gzip',
	'video/mp4',
	'video/webm',
	'audio/ogg'
]);

const SAFE_INLINE_IMAGE_MIMES = new Set<string>([
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/avif'
]);

/**
 * Normaliza un valor MIME eliminando parámetros (`; charset=...`), espacios y caracteres de control.
 */
export function normalizeMimeType(contentType: string | null | undefined): string {
	if (!contentType) {
		return '';
	}
	// Elimina CR/LF y caracteres de control ASCII antes de cortar parámetros
	let cleaned = '';
	for (let i = 0; i < contentType.length; i++) {
		const code = contentType.charCodeAt(i);
		if (code >= 0x20 && code !== 0x7f) {
			cleaned += contentType[i];
		}
	}
	const semi = cleaned.indexOf(';');
	const base = (semi === -1 ? cleaned : cleaned.slice(0, semi)).trim().toLowerCase();
	if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(base)) {
		return '';
	}
	return base;
}

export function isDangerousWebMime(mime: string): boolean {
	const normalized = normalizeMimeType(mime);
	if (!normalized) {
		return false;
	}
	return DANGEROUS_WEB_MIMES.has(normalized) || normalized.endsWith('+xml');
}

export function isSniffableBinaryMime(mime: string): boolean {
	return SNIFFABLE_BINARY_MIMES.has(normalizeMimeType(mime));
}

export function isSafeInlineImageMime(mime: string): boolean {
	return SAFE_INLINE_IMAGE_MIMES.has(normalizeMimeType(mime));
}

function matchBytes(bytes: Uint8Array, signature: ReadonlyArray<number>, offset = 0): boolean {
	if (bytes.length < offset + signature.length) {
		return false;
	}
	for (let i = 0; i < signature.length; i++) {
		if (bytes[offset + i] !== signature[i]) {
			return false;
		}
	}
	return true;
}

/**
 * Decodifica el prefijo textual soportando UTF-8 BOM, UTF-16LE/BE BOM y omitiendo bytes nulos `\x00`
 * (evita bypass con `\x00<svg>` o UTF-16 sin BOM) preservando separadores para bytes no ASCII.
 */
function decodeTextPrefix(bytes: Uint8Array, maxLen = SNIFF_HEADER_BYTES): string {
	if (bytes.length === 0) {
		return '';
	}

	// UTF-16LE BOM: FF FE
	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
		const end = Math.min(bytes.length, 2 + maxLen * 2);
		let text = '';
		for (let i = 2; i + 1 < end; i += 2) {
			const low = bytes[i];
			const high = bytes[i + 1];
			if (high === 0) {
				if (low === 0) continue;
				if (low === 0x09 || low === 0x0a || low === 0x0d || (low >= 0x20 && low <= 0x7e)) {
					text += String.fromCharCode(low);
				} else {
					text += ' ';
				}
			} else {
				text += ' ';
			}
		}
		return text.trimStart().toLowerCase();
	}

	// UTF-16BE BOM: FE FF
	if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
		const end = Math.min(bytes.length, 2 + maxLen * 2);
		let text = '';
		for (let i = 2; i + 1 < end; i += 2) {
			const high = bytes[i];
			const low = bytes[i + 1];
			if (high === 0) {
				if (low === 0) continue;
				if (low === 0x09 || low === 0x0a || low === 0x0d || (low >= 0x20 && low <= 0x7e)) {
					text += String.fromCharCode(low);
				} else {
					text += ' ';
				}
			} else {
				text += ' ';
			}
		}
		return text.trimStart().toLowerCase();
	}

	let start = 0;
	// Saltar UTF-8 BOM si existe
	if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		start = 3;
	}

	const end = Math.min(bytes.length, start + maxLen);
	let text = '';
	for (let i = start; i < end; i++) {
		const b = bytes[i];
		// Omitir 0x00 para neutralizar bypasses `\x00<svg>` y UTF-16 sin BOM
		if (b === 0) continue;
		if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e)) {
			text += String.fromCharCode(b);
		} else {
			text += ' ';
		}
	}
	return text.trimStart().toLowerCase();
}

type StrippedMarkupInfo = {
	text: string;
	hasXmlProlog: boolean;
	hasUnclosedComment: boolean;
	hasDoctype: boolean;
	doctypeTarget: 'svg' | 'html' | null;
};

function stripLeadingMarkupProlog(prefix: string): StrippedMarkupInfo {
	let current = prefix.trimStart();
	let hasXmlProlog = false;
	let hasUnclosedComment = false;
	let hasDoctype = false;
	let doctypeTarget: 'svg' | 'html' | null = null;
	let guard = 0;

	while (guard < 900) {
		guard++;
		if (current.startsWith('<!--')) {
			// HTML5 WHATWG §13.2.5.45-49: acepta comentarios abruptos (`<!-->`, `<!--->`) y cierre `--!>`
			// Evita bypass diferencial `<!-- foo --!><img src=x onerror=alert(1)> -->`
			const endRegular = current.indexOf('-->', 2);
			const endBang = current.indexOf('--!>', 4);
			let end = -1;
			let endLen = 3;
			if (endRegular !== -1 && (endBang === -1 || endRegular < endBang)) {
				end = endRegular;
				endLen = 3;
			} else if (endBang !== -1) {
				end = endBang;
				endLen = 4;
			}
			if (end === -1) {
				hasUnclosedComment = true;
				break;
			}
			current = current.slice(end + endLen).trimStart();
			continue;
		}
		if (current.startsWith('<?')) {
			hasXmlProlog = true;
			// En HTML5 (bogus comment) `<?` cierra en el primer `>`; en XML cierra en `?>`
			const endPi = current.indexOf('?>', 2);
			const endGt = current.indexOf('>', 2);
			if (endPi === -1 && endGt === -1) {
				break;
			}
			if (endGt !== -1 && (endPi === -1 || endGt < endPi)) {
				current = current.slice(endGt + 1).trimStart();
			} else {
				current = current.slice(endPi + 2).trimStart();
			}
			continue;
		}
		if (current.startsWith('<!doctype') || current.startsWith('<!entity')) {
			hasDoctype = true;
			const end = current.indexOf('>');
			const decl = end === -1 ? current : current.slice(0, end + 1);
			if (/^<!doctype\s+svg\b/i.test(decl)) {
				doctypeTarget = 'svg';
			} else if (/^<!doctype\s+html\b/i.test(decl)) {
				doctypeTarget = 'html';
			}
			if (end === -1) {
				break;
			}
			current = current.slice(end + 1).trimStart();
			continue;
		}
		break;
	}

	// Si tras 900 nodos de prólogo todavía sigue un comentario/XML/doctype, marcar como sospechoso
	if (current.startsWith('<!--') || current.startsWith('<?') || current.startsWith('<!doctype')) {
		hasUnclosedComment = true;
	}

	return { text: current, hasXmlProlog, hasUnclosedComment, hasDoctype, doctypeTarget };
}

function decodeHtmlEntitiesInAttr(input: string): string {
	return input
		.replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
			const trimmed = hex.replace(/^0+/, '') || '0';
			if (trimmed.length > 6) return '';
			const cp = Number.parseInt(trimmed, 16);
			return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
		})
		.replace(/&#(\d+);?/g, (_m, dec: string) => {
			const trimmed = dec.replace(/^0+/, '') || '0';
			if (trimmed.length > 7) return '';
			const cp = Number.parseInt(trimmed, 10);
			return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
		})
		.replace(/&colon;?/gi, ':')
		.replace(/&sol;?/gi, '/')
		.replace(/&tab;?/gi, '\t')
		.replace(/&newline;?/gi, '\n');
}

function stripCompactControlAndSpaces(str: string): string {
	let out = '';
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (code > 0x20 && code !== 0x7f) {
			out += str[i];
		}
	}
	return out;
}

function isHtmlWhitespace(code: number): boolean {
	return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

/**
 * Avanza desde el carácter posterior a `<tag` hasta el `>` que cierra la etiqueta siguiendo
 * las transiciones reales del tokenizador HTML5 (WHATWG §13.2.5.8–§13.2.5.40):
 * las comillas `"` / `'` SOLO abren un valor entrecomillado inmediatamente tras `=`,
 * evitando desincronizaciones como `<div class=a"b><img alt="c>d" onerror=alert(1)>`.
 */
function findHtmlTagClose(text: string, start: number): number {
	const len = text.length;
	// 0=TAG_NAME, 1=BEFORE_ATTR_NAME, 2=ATTR_NAME, 3=AFTER_ATTR_NAME,
	// 4=BEFORE_ATTR_VAL, 5=ATTR_VAL_DOUBLE, 6=ATTR_VAL_SINGLE, 7=ATTR_VAL_UNQUOTED
	let state = 0;
	for (let j = start; j < len; j++) {
		const ch = text.charCodeAt(j);
		switch (state) {
			case 0: // TAG_NAME
				if (ch === 0x3e) return j;
				if (isHtmlWhitespace(ch) || ch === 0x2f) state = 1;
				break;
			case 1: // BEFORE_ATTR_NAME
				if (ch === 0x3e) return j;
				if (!isHtmlWhitespace(ch) && ch !== 0x2f) state = 2;
				break;
			case 2: // ATTR_NAME (comillas aquí NO abren valor entrecomillado)
				if (ch === 0x3e) return j;
				if (ch === 0x3d) state = 4;
				else if (isHtmlWhitespace(ch)) state = 3;
				else if (ch === 0x2f) state = 1;
				break;
			case 3: // AFTER_ATTR_NAME
				if (ch === 0x3e) return j;
				if (ch === 0x3d) state = 4;
				else if (ch === 0x2f) state = 1;
				else if (!isHtmlWhitespace(ch)) state = 2;
				break;
			case 4: // BEFORE_ATTR_VAL
				if (ch === 0x3e) return j;
				if (isHtmlWhitespace(ch)) break;
				if (ch === 0x22) state = 5;
				else if (ch === 0x27) state = 6;
				else state = 7;
				break;
			case 5: // ATTR_VAL_DOUBLE
				if (ch === 0x22) state = 1;
				break;
			case 6: // ATTR_VAL_SINGLE
				if (ch === 0x27) state = 1;
				break;
			case 7: // ATTR_VAL_UNQUOTED (comillas aquí NO abren valor entrecomillado)
				if (ch === 0x3e) return j;
				if (isHtmlWhitespace(ch)) state = 1;
				break;
		}
	}
	return -1;
}

/**
 * Escaneo lineal O(N) (sin backtracking ReDoS y fiel al tokenizador HTML5 WHATWG §13.2.5)
 * dentro de etiquetas `<...>` para detectar atributos de evento (`on*=`) o URIs ejecutables
 * (`javascript:`, `vbscript:`, `data:text/html|image/svg|text/javascript|...`), incluso con `>` dentro
 * de atributos entrecomillados, comillas en atributos sin comillas, entidades HTML o tabs/newlines.
 */
function containsDangerousHtmlTagOrAttr(text: string): boolean {
	let i = 0;
	const len = text.length;
	while (i < len) {
		const open = text.indexOf('<', i);
		if (open === -1 || open + 1 >= len) {
			break;
		}
		const nextChar = text.charCodeAt(open + 1);
		// Debe iniciar un nombre de etiqueta ASCII válido [a-z]
		if (nextChar < 0x61 || nextChar > 0x7a) {
			i = open + 1;
			continue;
		}
		const close = findHtmlTagClose(text, open + 2);
		const tagBody = close === -1 ? text.slice(open + 1) : text.slice(open + 1, close);
		if (/(?:[\s/"'`])on[a-z]{2,48}\s*=/i.test(tagBody)) {
			return true;
		}
		// Decodificar entidades HTML y eliminar tabs/newlines/control dentro del cuerpo de la etiqueta
		// (los navegadores ignoran \t/\n/\r dentro del esquema de URL en atributos href/action/src)
		const decodedCompact = stripCompactControlAndSpaces(decodeHtmlEntitiesInAttr(tagBody));
		if (
			/(?:javascript|vbscript):/i.test(decodedCompact) ||
			/data:(?:text\/html|image\/svg|application\/xhtml|text\/xml|application\/xml|text\/javascript|application\/(?:x-)?javascript|(?:text|application)\/ecmascript|text\/xsl|[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+\+xml)/i.test(
				decodedCompact
			)
		) {
			return true;
		}
		if (close === -1) {
			break;
		}
		i = close + 1;
	}
	return false;
}

/**
 * Detecta tipos MIME comunes a partir de sus magic bytes (sin dependencias externas, apto para V8 isolate).
 * Incluye detección endurecida de HTML, SVG y XML activo (incluso tras BOM UTF-8/UTF-16, bytes nulos,
 * comentarios `<!-- ... -->`, instrucciones `<?...?>`, namespaces `<a:svg>` o barras `<svg/onload=...>`)
 * para prevenir ataques de MIME spoofing / Stored XSS.
 */
export function detectMimeFromBytes(bytes: Uint8Array): string | null {
	if (bytes.length === 0) {
		return null;
	}

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (matchBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
		return 'image/png';
	}

	// JPEG: FF D8 FF + marcador válido (>= 0xC0, evita polyglot `\xFF\xD8\xFF<script>`)
	if (bytes.length >= 4 && matchBytes(bytes, [0xff, 0xd8, 0xff]) && bytes[3] >= 0xc0) {
		return 'image/jpeg';
	}

	// GIF87a / GIF89a (W3C GIF89a): cabecera mínima 14 B, dimensiones > 0 y validación estructural
	// del bloque posterior a la Global Color Table (bloquea polyglots ASCII como `GIF89aAAAA   !<svg>` o `;` con cola)
	if (
		bytes.length >= 14 &&
		(matchBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
			matchBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))
	) {
		const width = bytes[6] | (bytes[7] << 8);
		const height = bytes[8] | (bytes[9] << 8);
		const packed = bytes[10];
		const gctBytes = (packed & 0x80) !== 0 ? 3 * (1 << ((packed & 0x07) + 1)) : 0;
		const nextOffset = 13 + gctBytes;
		if (width > 0 && height > 0 && bytes.length > nextOffset) {
			const introducer = bytes[nextOffset];
			if (introducer === 0x3b) {
				// Trailer `;`: debe marcar el fin real del archivo (sin cola HTML/SVG)
				if (bytes.length === nextOffset + 1) {
					return 'image/gif';
				}
			} else if (introducer === 0x21 && bytes.length > nextOffset + 1) {
				// Extension Introducer `!`: solo etiquetas GIF válidas (GCE 0xF9, App 0xFF, Comment 0xFE, PlainText 0x01)
				const label = bytes[nextOffset + 1];
				if (label === 0xf9 || label === 0xff || label === 0xfe || label === 0x01) {
					return 'image/gif';
				}
			} else if (introducer === 0x2c && bytes.length > nextOffset + 10) {
				// Image Descriptor `,`: dimensiones > 0 y LZW Minimum Code Size válido (2..8) tras posible LCT
				const imgW = bytes[nextOffset + 5] | (bytes[nextOffset + 6] << 8);
				const imgH = bytes[nextOffset + 7] | (bytes[nextOffset + 8] << 8);
				const imgPacked = bytes[nextOffset + 9];
				const lctBytes = (imgPacked & 0x80) !== 0 ? 3 * (1 << ((imgPacked & 0x07) + 1)) : 0;
				const lzwOffset = nextOffset + 10 + lctBytes;
				if (
					imgW > 0 &&
					imgH > 0 &&
					bytes.length > lzwOffset &&
					bytes[lzwOffset] >= 2 &&
					bytes[lzwOffset] <= 8
				) {
					return 'image/gif';
				}
			}
		}
	}

	// WebP: RIFF....WEBP (RFC 9649). Para payloads >12 B valida chunk VP8 /VP8L/VP8X,
	// coherencia chunkSize + 12 <= riffSize y firmas binarias VP8 (9D 01 2A), VP8L (0x2F) o VP8X (size === 10),
	// bloqueando polyglots ASCII como `RIFFAAAAWEBPVP8 <svg onload=alert(1)>`
	if (
		bytes.length >= 12 &&
		matchBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
		matchBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
	) {
		const riffSize = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
		if (bytes.length === 12) {
			if (riffSize >= 12) {
				return 'image/webp';
			}
		} else if (
			bytes.length >= 20 &&
			matchBytes(bytes, [0x56, 0x50, 0x38], 12) &&
			(bytes[15] === 0x20 || bytes[15] === 0x4c || bytes[15] === 0x58)
		) {
			const chunkSize =
				(bytes[16] | (bytes[17] << 8) | (bytes[18] << 16) | (bytes[19] << 24)) >>> 0;
			const sizeCoherent = riffSize >= 12 && chunkSize + 12 <= riffSize;
			if (sizeCoherent) {
				if (bytes[15] === 0x20) {
					// VP8 lossy: exigir código de sincronización de keyframe 9D 01 2A en offset 23..25
					if (bytes.length >= 26 && matchBytes(bytes, [0x9d, 0x01, 0x2a], 23)) {
						return 'image/webp';
					}
				} else if (bytes[15] === 0x4c) {
					// VP8L lossless (RFC 9649 §4.1): firma 0x2F en offset 20 y version_number (bits 29..31) === 0
					// (bloquea polyglot ASCII `RIFFzzzzWEBPVP8LAAAA/<svg onload=alert(1)>`)
					if (bytes.length >= 25 && bytes[20] === 0x2f && (bytes[24] & 0xe0) === 0) {
						return 'image/webp';
					}
				} else if (chunkSize === 10 && bytes.length >= 21 && (bytes[20] & 0xc1) === 0) {
					// VP8X extended: chunkSize exacto = 10 y bits reservados 0, 6, 7 en 0
					return 'image/webp';
				}
			}
		}
	}

	// BMP: 42 4D + cabecera mínima de 26 bytes, bytes reservados en 0 y offset de píxeles >= 26
	if (bytes.length >= 26 && matchBytes(bytes, [0x42, 0x4d])) {
		const reserved = bytes[6] | bytes[7] | bytes[8] | bytes[9];
		const pixelOffset =
			(bytes[10] | (bytes[11] << 8) | (bytes[12] << 16) | (bytes[13] << 24)) >>> 0;
		if (reserved === 0 && pixelOffset >= 26) {
			return 'image/bmp';
		}
	}

	// ICO: 00 00 01 00 + al menos 1 entrada válida (header 6 B + dir 16 B = 22 B; bloquea `\0\0\x01\0<svg>`)
	if (bytes.length >= 22 && matchBytes(bytes, [0x00, 0x00, 0x01, 0x00])) {
		const imageCount = bytes[4] | (bytes[5] << 8);
		if (imageCount >= 1 && imageCount <= 256) {
			return 'image/x-icon';
		}
	}

	// TIFF: II*\x00 (little-endian) o MM\x00* (big-endian) + mínimo 8 bytes con offset IFD >= 8
	if (bytes.length >= 8 && matchBytes(bytes, [0x49, 0x49, 0x2a, 0x00])) {
		const ifdOffset = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
		if (ifdOffset >= 8) {
			return 'image/tiff';
		}
	}
	if (bytes.length >= 8 && matchBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])) {
		const ifdOffset = ((bytes[4] << 24) | (bytes[5] << 16) | (bytes[6] << 8) | bytes[7]) >>> 0;
		if (ifdOffset >= 8) {
			return 'image/tiff';
		}
	}

	// PDF: %PDF-1.[0-9] o %PDF-2.[0-9] seguido de EOL (\r o \n) según ISO 32000-1 §7.5.2
	// (bloquea polyglot `%PDF-1.7<script>alert(1)</script>`)
	if (
		bytes.length >= 9 &&
		matchBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) &&
		(bytes[5] === 0x31 || bytes[5] === 0x32) &&
		bytes[6] === 0x2e &&
		bytes[7] >= 0x30 &&
		bytes[7] <= 0x39 &&
		(bytes[8] === 0x0a || bytes[8] === 0x0d)
	) {
		return 'application/pdf';
	}

	// ZIP / DOCX / XLSX / ODT: local header >= 30 B (PK\x03\x04) o EOCD >= 22 B (PK\x05\x06)
	if (
		(bytes.length >= 30 && matchBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) ||
		(bytes.length >= 22 && matchBytes(bytes, [0x50, 0x4b, 0x05, 0x06]))
	) {
		return 'application/zip';
	}

	// GZIP: 1F 8B
	if (bytes.length >= 10 && matchBytes(bytes, [0x1f, 0x8b])) {
		return 'application/gzip';
	}

	// WebM / EBML: 1A 45 DF A3
	if (matchBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
		return 'video/webm';
	}

	// OGG: OggS + byte de versión 0x00 (bloquea polyglot `OggS<script>`)
	if (bytes.length >= 5 && matchBytes(bytes, [0x4f, 0x67, 0x67, 0x53, 0x00])) {
		return 'audio/ogg';
	}

	// ISO Base Media (AVIF / MP4): boxSize válido (16..512) + ftyp<brand> (bloquea `AAAAftypavif<svg>`)
	if (bytes.length >= 16 && matchBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
		const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
		if (boxSize >= 16 && boxSize <= 512) {
			const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
			if (brand === 'avif' || brand === 'avis') {
				return 'image/avif';
			}
			if (
				brand === 'isom' ||
				brand === 'iso2' ||
				brand === 'mp41' ||
				brand === 'mp42' ||
				brand === 'M4V ' ||
				brand === 'qt  '
			) {
				return 'video/mp4';
			}
		}
	}

	// Detección endurecida de payloads activos web (SVG / HTML / XML / XXE)
	const rawPrefix = decodeTextPrefix(bytes, SNIFF_HEADER_BYTES);
	const {
		text: stripped,
		hasXmlProlog,
		hasUnclosedComment,
		hasDoctype,
		doctypeTarget
	} = stripLeadingMarkupProlog(rawPrefix);

	if (
		doctypeTarget === 'svg' ||
		stripped.startsWith('<svg') ||
		/<(?:[a-z0-9_-]+:)?svg(?:[\s/>]|$)/i.test(stripped) ||
		stripped.includes('http://www.w3.org/2000/svg')
	) {
		return 'image/svg+xml';
	}

	if (
		doctypeTarget === 'html' ||
		/<(?:!doctype\s+html|(?:[a-z0-9_-]+:)?(?:html|script|head|body|iframe|object|embed|style|math|form|frameset|applet|meta|link|base))(?:[\s/>]|$)/i.test(
			stripped
		) ||
		stripped.includes('http://www.w3.org/1999/xhtml') ||
		containsDangerousHtmlTagOrAttr(stripped)
	) {
		return 'text/html';
	}

	if (
		hasXmlProlog ||
		hasUnclosedComment ||
		hasDoctype ||
		/<!(?:doctype|entity)\b/i.test(stripped)
	) {
		return 'text/xml';
	}

	return null;
}

/**
 * Resuelve el MIME efectivo bajo modo `sniffMime: true`:
 * - Payloads web activos detectados (`text/html`, `image/svg+xml`, `text/xml`, etc.) prevalecen siempre.
 * - Cualquier MIME binario verificable (PNG/JPEG/WebP/GIF/AVIF/BMP/ICO/TIFF/PDF/ZIP/GZIP/MP4/WebM/OGG)
 *   DEBE coincidir con sus magic bytes reales; si es un archivo vacío (0 bytes) o texto/JS camuflado,
 *   se degrada a `'application/octet-stream'` para forzar rechazo en el schema.
 */
export function resolveSniffedMime(declaredMime: string, detectedMime: string | null): string {
	const normalizedDeclared = normalizeMimeType(declaredMime);

	if (detectedMime) {
		if (isDangerousWebMime(detectedMime)) {
			return detectedMime;
		}
		if (normalizedDeclared && detectedMime !== normalizedDeclared) {
			return detectedMime;
		}
		return normalizedDeclared || detectedMime;
	}

	// Sin firma binaria detectada: si declaró un formato binario verificable, es falsificación o archivo corrupto/vacío
	if (normalizedDeclared && isSniffableBinaryMime(normalizedDeclared)) {
		return 'application/octet-stream';
	}

	return normalizedDeclared;
}
