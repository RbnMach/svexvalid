export type TokenType =
	| 'plain'
	| 'comment'
	| 'string'
	| 'keyword'
	| 'number'
	| 'tag'
	| 'attr'
	| 'fn'
	| 'type'
	| 'rune'
	| 'punct';

export type CodeToken = {
	type: TokenType;
	value: string;
};

const KEYWORDS = new Set([
	'import',
	'export',
	'from',
	'const',
	'let',
	'var',
	'function',
	'async',
	'await',
	'return',
	'if',
	'else',
	'for',
	'of',
	'in',
	'try',
	'catch',
	'finally',
	'throw',
	'new',
	'type',
	'interface',
	'as',
	'typeof',
	'true',
	'false',
	'null',
	'undefined',
	'void'
]);

const RUNES = new Set([
	'$state',
	'$derived',
	'$effect',
	'$props',
	'$bindable',
	'$inspect',
	'#if',
	':else',
	'/if',
	'#each',
	'/each',
	'@const'
]);

const TYPE_NAMES = new Set([
	'string',
	'number',
	'boolean',
	'File',
	'Response',
	'Promise',
	'Record',
	'Array',
	'SvexValidateMode',
	'SvexExistingFile',
	'ConvexError'
]);

function pushMultiline(lines: CodeToken[][], type: TokenType, raw: string) {
	const parts = raw.split('\n');
	for (let i = 0; i < parts.length; i++) {
		if (i > 0) lines.push([]);
		const part = parts[i];
		if (part.length > 0) {
			lines[lines.length - 1].push({ type, value: part });
		}
	}
}

/**
 * Tokenizador léxico ligero para Svelte 5 + TypeScript + Convex.
 * Produce tokens tipados (sin `{@html}`) listos para colorearse con variables CSS de tema claro/oscuro.
 */
export function tokenizeCode(source: string): CodeToken[][] {
	const lines: CodeToken[][] = [[]];
	let i = 0;
	const n = source.length;

	while (i < n) {
		const ch = source[i];
		const next = source[i + 1] ?? '';

		// Salto de línea
		if (ch === '\n') {
			lines.push([]);
			i++;
			continue;
		}

		// Espacios en blanco
		if (ch === ' ' || ch === '\t' || ch === '\r') {
			let j = i + 1;
			while (j < n && (source[j] === ' ' || source[j] === '\t' || source[j] === '\r')) j++;
			lines[lines.length - 1].push({ type: 'plain', value: source.slice(i, j) });
			i = j;
			continue;
		}

		// Comentario HTML <!-- ... -->
		if (source.startsWith('<!--', i)) {
			const end = source.indexOf('-->', i + 4);
			const slice = end === -1 ? source.slice(i) : source.slice(i, end + 3);
			pushMultiline(lines, 'comment', slice);
			i += slice.length;
			continue;
		}

		// Comentario de línea //
		if (ch === '/' && next === '/') {
			const end = source.indexOf('\n', i);
			const slice = end === -1 ? source.slice(i) : source.slice(i, end);
			lines[lines.length - 1].push({ type: 'comment', value: slice });
			i += slice.length;
			continue;
		}

		// Comentario de bloque /* ... */
		if (ch === '/' && next === '*') {
			const end = source.indexOf('*/', i + 2);
			const slice = end === -1 ? source.slice(i) : source.slice(i, end + 2);
			pushMultiline(lines, 'comment', slice);
			i += slice.length;
			continue;
		}

		// Cadenas de texto ('...', "...", `...`)
		if (ch === "'" || ch === '"' || ch === '`') {
			const quote = ch;
			let j = i + 1;
			while (j < n) {
				if (source[j] === '\\') {
					j += 2;
					continue;
				}
				if (source[j] === quote) {
					j++;
					break;
				}
				j++;
			}
			pushMultiline(lines, 'string', source.slice(i, j));
			i = j;
			continue;
		}

		// Directivas Svelte {#if}, {#each}, {:else}, {/if}, {@const}
		if (ch === '{' && (next === '#' || next === ':' || next === '/' || next === '@')) {
			let j = i + 2;
			while (j < n && /[a-zA-Z]/.test(source[j])) j++;
			const directive = source.slice(i + 1, j);
			lines[lines.length - 1].push({ type: 'punct', value: '{' });
			lines[lines.length - 1].push({
				type: RUNES.has(directive) ? 'rune' : 'keyword',
				value: directive
			});
			i = j;
			continue;
		}

		// Etiquetas HTML/Svelte (<form, </form, <script, <FileDropzone, />)
		if (ch === '<' && (next === '/' || /[a-zA-Z]/.test(next))) {
			let j = i + 1;
			let slash = '';
			if (source[j] === '/') {
				slash = '/';
				j++;
			}
			const startName = j;
			while (j < n && /[a-zA-Z0-9_-]/.test(source[j])) j++;
			const tagName = source.slice(startName, j);
			// Evitar confundir genéricos TS simples como `Array<string>` si viene justo después de un identificador
			const currentLine = lines[lines.length - 1];
			const prev = currentLine[currentLine.length - 1];
			const looksLikeGeneric =
				!slash &&
				prev !== undefined &&
				(prev.type === 'type' || prev.type === 'fn' || prev.type === 'plain') &&
				/[a-zA-Z0-9_]$/.test(prev.value);

			if (!looksLikeGeneric && tagName.length > 0) {
				currentLine.push({ type: 'punct', value: '<' + slash });
				currentLine.push({
					type: /^[A-Z]/.test(tagName) ? 'type' : 'tag',
					value: tagName
				});
				i = j;
				continue;
			}
		}

		// Números (incluyendo 10_000, 0.01)
		if (/[0-9]/.test(ch)) {
			let j = i + 1;
			while (j < n && /[0-9._]/.test(source[j])) j++;
			lines[lines.length - 1].push({ type: 'number', value: source.slice(i, j) });
			i = j;
			continue;
		}

		// Identificadores, keywords, runes ($state), tipos y llamadas a funciones
		if (/[a-zA-Z_$]/.test(ch)) {
			let j = i + 1;
			while (j < n && /[a-zA-Z0-9_$]/.test(source[j])) j++;
			const word = source.slice(i, j);

			// Mirar el siguiente carácter no-espacio para detectar fn( o prop: o attr=
			let k = j;
			while (k < n && source[k] === ' ') k++;
			const after = source[k] ?? '';

			let type: TokenType = 'plain';
			if (RUNES.has(word)) {
				type = 'rune';
			} else if (KEYWORDS.has(word)) {
				type = 'keyword';
			} else if (TYPE_NAMES.has(word) || (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && after !== '(')) {
				type = 'type';
			} else if (after === '(') {
				type = 'fn';
			} else if (after === '=' && source[k + 1] !== '=') {
				type = 'attr';
			} else if (after === ':' && source[k + 1] !== ':') {
				type = 'attr';
			}

			lines[lines.length - 1].push({ type, value: word });
			i = j;
			continue;
		}

		// Puntuación y operadores
		if (/[{}()[\].,;:?!+\-*/=<>|&]/.test(ch)) {
			lines[lines.length - 1].push({ type: 'punct', value: ch });
			i++;
			continue;
		}

		// Cualquier otro carácter
		lines[lines.length - 1].push({ type: 'plain', value: ch });
		i++;
	}

	return lines;
}
