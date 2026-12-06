import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod';
import { isSvexMessage, isSvexValidationError } from '../../src/lib/shared/protocol.js';
import {
	cloneContainerValue,
	extractPathSegments,
	formatPath,
	getByPath,
	parseDotPath,
	setByPath
} from '../../src/lib/shared/path.js';
import { extractStandardIssues } from '../../src/lib/shared/standard.js';
import {
	detectMimeFromBytes,
	isDangerousWebMime,
	isSniffableBinaryMime,
	normalizeMimeType,
	resolveSniffedMime
} from '../../src/lib/shared/mime.js';
import {
	svexSanitizeDeep,
	svexSanitizeFilename,
	svexSanitizeText,
	timingSafeEqualHex,
	timingSafeEqualSha256
} from '../../src/lib/shared/sanitize.js';

describe('shared/protocol type guards', () => {
	it('valida contratos __svex de validación y rechaza payloads malformados', () => {
		expect(
			isSvexValidationError({
				__svex: 'validation',
				issues: [{ path: 'nombre', message: 'Requerido' }]
			})
		).toBe(true);

		expect(isSvexValidationError(null)).toBe(false);
		expect(isSvexValidationError({ __svex: 'validation', issues: 'no-array' })).toBe(false);
		expect(
			isSvexValidationError({ __svex: 'validation', issues: [{ path: 123, message: 'x' }] })
		).toBe(false);
		expect(isSvexValidationError({ __svex: 'message', type: 'success', text: 'ok' })).toBe(false);
	});

	it('valida contratos __svex de mensajes y rechaza formatos inválidos', () => {
		expect(isSvexMessage({ __svex: 'message', type: 'success', text: 'Guardado' })).toBe(true);
		expect(
			isSvexMessage({
				__svex: 'message',
				type: 'warning',
				text: 'Atención',
				data: { id: '1' },
				meta: { duration: 4000 }
			})
		).toBe(true);

		expect(isSvexMessage({ __svex: 'message', type: '', text: 'vacío' })).toBe(false);
		expect(isSvexMessage({ __svex: 'message', type: 'info', text: 42 })).toBe(false);
		expect(isSvexMessage({ __svex: 'message', type: 'info', text: 'ok', meta: 'invalido' })).toBe(
			false
		);
	});
});

describe('shared/path seguridad y normalización', () => {
	it('normaliza rutas de Valibot y Zod (anidadas, arrays y raíz $form)', async () => {
		const valibotSchema = v.pipe(
			v.object({
				direccion: v.object({
					calle: v.pipe(v.string(), v.minLength(3, 'Calle corta'))
				}),
				items: v.array(v.pipe(v.string(), v.minLength(2, 'Item corto')))
			}),
			v.check(() => false, 'Error global Valibot')
		);
		const vRes = await valibotSchema['~standard'].validate({
			direccion: { calle: 'a' },
			items: ['ok', 'x']
		});
		const vIssues = extractStandardIssues(vRes.issues ?? []);
		expect(vIssues).toEqual(
			expect.arrayContaining([
				{ path: 'direccion.calle', message: 'Calle corta' },
				{ path: 'items.1', message: 'Item corto' }
			])
		);

		const vRoot = await valibotSchema['~standard'].validate({
			direccion: { calle: 'Av Principal' },
			items: ['ok']
		});
		expect(extractStandardIssues(vRoot.issues ?? [])).toEqual([
			{ path: '$form', message: 'Error global Valibot' }
		]);

		const zodSchema = z
			.object({
				direccion: z.object({
					calle: z.string().min(3, 'Calle corta Zod')
				}),
				items: z.array(z.string().min(2, 'Item corto Zod'))
			})
			.refine(() => false, 'Error global Zod');

		const zRes = await zodSchema['~standard'].validate({
			direccion: { calle: 'a' },
			items: ['ok', 'x']
		});
		expect(extractStandardIssues(zRes.issues ?? [])).toEqual(
			expect.arrayContaining([
				{ path: 'direccion.calle', message: 'Calle corta Zod' },
				{ path: 'items.1', message: 'Item corto Zod' }
			])
		);

		const zRoot = await zodSchema['~standard'].validate({
			direccion: { calle: 'Av Principal' },
			items: ['ok']
		});
		expect(extractStandardIssues(zRoot.issues ?? [])).toEqual([
			{ path: '$form', message: 'Error global Zod' }
		]);
	});

	it('bloquea prototype pollution en paths y clonación', () => {
		expect(parseDotPath('__proto__.polluted')).toEqual([]);
		expect(parseDotPath('constructor.prototype.admin')).toEqual([]);
		expect(extractPathSegments(['__proto__', 'isAdmin'])).toEqual([]);
		expect(formatPath([{ key: 'constructor' }, { key: 'x' }])).toBe('$form');

		const target: Record<string, unknown> = {};
		expect(setByPath(target, ['__proto__', 'polluted'], true)).toBe(false);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();

		const valid = setByPath(target, ['direccion', 'calle'], 'Central');
		expect(valid).toBe(true);
		expect(getByPath(target, ['direccion', 'calle'])).toBe('Central');

		const src = JSON.parse('{"__proto__":{"evil":true},"ok":1}') as Record<string, unknown>;
		const cloned = cloneContainerValue(src);
		expect(Object.prototype.hasOwnProperty.call(cloned, '__proto__')).toBe(false);
		expect(cloned.ok).toBe(1);

		// Bloquea DoS de arrays dispersos gigantes
		const sparseTarget: Record<string, unknown> = { items: [] };
		expect(setByPath(sparseTarget, ['items', 99_999_999], 'boom')).toBe(false);
	});
});

describe('shared/mime normalización y detección de magic bytes', () => {
	it('normaliza headers Content-Type con parámetros y caracteres de control', () => {
		expect(normalizeMimeType('Image/PNG; charset=utf-8')).toBe('image/png');
		expect(normalizeMimeType('image/jpeg\r\nX-Injected: 1')).toBe('');
		expect(normalizeMimeType('  application/pdf ; boundary=abc ')).toBe('application/pdf');
		expect(normalizeMimeType(undefined)).toBe('');
	});

	it('detecta firmas binarias reales y bloquea HTML/SVG camuflados', () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
		const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
		const webp = new Uint8Array([
			0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
		]);
		const pdf = new TextEncoder().encode('%PDF-1.7\n');
		const svg = new TextEncoder().encode(
			'  <svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
		);
		const htmlWithBom = new Uint8Array([
			0xef,
			0xbb,
			0xbf,
			...new TextEncoder().encode('<!DOCTYPE html><html><script>alert(1)</script></html>')
		]);

		expect(detectMimeFromBytes(png)).toBe('image/png');
		expect(detectMimeFromBytes(jpeg)).toBe('image/jpeg');
		expect(detectMimeFromBytes(webp)).toBe('image/webp');
		expect(detectMimeFromBytes(pdf)).toBe('application/pdf');
		expect(detectMimeFromBytes(svg)).toBe('image/svg+xml');
		expect(detectMimeFromBytes(htmlWithBom)).toBe('text/html');
		expect(isDangerousWebMime('image/svg+xml')).toBe(true);
		expect(isDangerousWebMime('text/html; charset=utf-8')).toBe(true);
		expect(isDangerousWebMime('image/png')).toBe(false);

		// Bypass con comentarios XML/HTML previos
		const commentedSvg = new TextEncoder().encode(
			'<!-- innocent comment --><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
		);
		const commentedScript = new TextEncoder().encode('<!-- x --><script>alert(1)</script>');
		expect(detectMimeFromBytes(commentedSvg)).toBe('image/svg+xml');
		expect(detectMimeFromBytes(commentedScript)).toBe('text/html');

		// Sniffing estricto: archivo vacío o JS plano fingiendo ser PNG -> application/octet-stream
		expect(isSniffableBinaryMime('image/png')).toBe(true);
		expect(resolveSniffedMime('image/png', null)).toBe('application/octet-stream');
		expect(resolveSniffedMime('application/pdf', null)).toBe('application/octet-stream');
		expect(resolveSniffedMime('image/png', 'image/png')).toBe('image/png');
		expect(resolveSniffedMime('image/png', 'image/svg+xml')).toBe('image/svg+xml');
	});
});

describe('shared/sanitize Unicode, BiDi, filenames y SHA-256 timing-safe', () => {
	it('elimina bytes nulos, control chars y BiDi overrides preservando acentos y saltos', () => {
		const raw = 'Hola\u0000 \u202EMundo\u0007\nLínea 2';
		expect(svexSanitizeText(raw)).toBe('Hola Mundo\nLínea 2');
		expect(svexSanitizeText('e\u0301')).toBe('é');
	});

	it('sanea nombres de archivo contra traversal, CRLF, comillas y BiDi', () => {
		expect(svexSanitizeFilename('../../evil\r\n"factura\u202Egnp.exe')).toBe('evilfacturagnp.exe');
		expect(svexSanitizeFilename('../../../')).toBe('archivo');
		expect(svexSanitizeFilename('\u0000\u202E   ', 'doc')).toBe('doc');
	});

	it('sanea objetos anidados preservando File y valida SHA-256 en tiempo constante', () => {
		const file = new File(['abc'], 'a.txt', { type: 'text/plain' });
		const cleaned = svexSanitizeDeep({
			nombre: 'Café\u0000\u202E',
			tags: ['ok\u0007'],
			archivo: file
		});
		expect(cleaned.nombre).toBe('Café');
		expect(cleaned.tags).toEqual(['ok']);
		expect(cleaned.archivo).toBe(file);

		const hash = 'a'.repeat(64);
		expect(timingSafeEqualHex(hash, 'A'.repeat(64))).toBe(true);
		expect(timingSafeEqualHex(hash, `${'a'.repeat(63)}b`)).toBe(false);
		expect(timingSafeEqualHex('not-hex!', 'not-hex!')).toBe(false);

		// Comparación cross-formato Hex (Web Crypto) <-> Base64 (Convex _storage.sha256)
		expect(
			timingSafeEqualSha256(
				'4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
				'TEtqO+ExSrhhOL70MU3eAi5gCWDYaJosj4YxgC0g2rY='
			)
		).toBe(true);
		expect(
			timingSafeEqualSha256(
				'0000000000000000000000000000000000000000000000000000000000000000',
				'TEtqO+ExSrhhOL70MU3eAi5gCWDYaJosj4YxgC0g2rY='
			)
		).toBe(false);
	});
});
