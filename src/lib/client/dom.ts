import type { SvexIssue } from '../shared/protocol.js';

export type FormControlElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function isFormControl(el: unknown): el is FormControlElement {
	if (!(el instanceof HTMLElement)) {
		return false;
	}
	const tag = el.tagName;
	return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

export function isFileInput(el: Element): el is HTMLInputElement {
	return el instanceof HTMLInputElement && el.type === 'file';
}

export function isNumberInput(el: Element): el is HTMLInputElement {
	return el instanceof HTMLInputElement && (el.type === 'number' || el.type === 'range');
}

export function isTextLikeControl(el: Element): boolean {
	if (el instanceof HTMLTextAreaElement) {
		return true;
	}
	if (!(el instanceof HTMLInputElement)) {
		return false;
	}
	const type = el.type.toLowerCase();
	return (
		type === 'text' ||
		type === 'email' ||
		type === 'password' ||
		type === 'search' ||
		type === 'tel' ||
		type === 'url' ||
		type === 'number'
	);
}

function hasAsciiControlChars(str: string): boolean {
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
			return true;
		}
	}
	return false;
}

export function isValidUploadUrl(url: string): boolean {
	if (typeof url !== 'string' || hasAsciiControlChars(url)) {
		return false;
	}
	const trimmed = url.trim();
	if (trimmed.length === 0) {
		return false;
	}
	// Solo URLs absolutas http(s):// o rutas relativas locales que comiencen por un único "/" (no "//host")
	const isHttp = /^https?:\/\//i.test(trimmed);
	const isLocalPath = trimmed.startsWith('/') && !trimmed.startsWith('//');
	if (!isHttp && !isLocalPath) {
		return false;
	}
	try {
		const parsed = new URL(
			trimmed,
			typeof window !== 'undefined' ? window.location.origin : 'https://localhost'
		);
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
			return false;
		}
		// Bloquear credenciales incrustadas (https://user:pass@host)
		if (parsed.username || parsed.password) {
			return false;
		}
		return true;
	} catch {
		return false;
	}
}

/**
 * Valida que una URL de previsualización (`previewUrl`) no pueda ejecutar scripts (`javascript:`, `data:`, `vbscript:`).
 * Permite únicamente `https:`, `http:`, `blob:` o rutas relativas locales de un solo `/`.
 */
export function isSafePreviewUrl(url: string | null | undefined): url is string {
	if (typeof url !== 'string' || hasAsciiControlChars(url)) {
		return false;
	}
	const trimmed = url.trim();
	if (trimmed.length === 0) {
		return false;
	}
	if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
		return true;
	}
	if (!/^(?:https?:\/\/|blob:)/i.test(trimmed)) {
		return false;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.username || parsed.password) {
			return false;
		}
		return (
			parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:'
		);
	} catch {
		return false;
	}
}

function getCheckboxGroup(elements: ReadonlySet<FormControlElement>): HTMLInputElement[] {
	const boxes: HTMLInputElement[] = [];
	for (const el of elements) {
		if (el instanceof HTMLInputElement && el.type === 'checkbox') {
			boxes.push(el);
		}
	}
	return boxes;
}

function getRadioGroup(elements: ReadonlySet<FormControlElement>): HTMLInputElement[] {
	const radios: HTMLInputElement[] = [];
	for (const el of elements) {
		if (el instanceof HTMLInputElement && el.type === 'radio') {
			radios.push(el);
		}
	}
	return radios;
}

/**
 * Deduce el tipo y valor del control HTML nativo sin necesidad de `.as('text')`.
 */
export function readControlValue(
	el: FormControlElement,
	groupElements: ReadonlySet<FormControlElement>,
	currentValue?: unknown
): unknown {
	if (el instanceof HTMLSelectElement) {
		if (el.multiple) {
			return Array.from(el.selectedOptions, (opt) => opt.value);
		}
		return el.value;
	}

	if (el instanceof HTMLTextAreaElement) {
		return el.value;
	}

	const type = el.type.toLowerCase();
	if (type === 'number' || type === 'range') {
		if (el.value === '') {
			return undefined;
		}
		return Number.isFinite(el.valueAsNumber) ? el.valueAsNumber : undefined;
	}

	if (type === 'checkbox') {
		const group = getCheckboxGroup(groupElements);
		if (group.length > 1 || Array.isArray(currentValue)) {
			return group.filter((box) => box.checked).map((box) => box.value);
		}
		return el.checked;
	}

	if (type === 'radio') {
		const group = getRadioGroup(groupElements);
		const checked = group.find((radio) => radio.checked);
		return checked ? checked.value : undefined;
	}

	if (type === 'file') {
		const files = el.files ? Array.from(el.files) : [];
		return el.multiple ? files : files[0];
	}

	return el.value;
}

/**
 * Sincroniza un valor desde `data[field]` hacia el elemento DOM respetando los casos límite:
 * - Nunca asigna `.value` no vacío a `<input type="file">`.
 * - No sobrescribe estados intermedios de `<input type="number">` mientras está enfocado (`"1."`, `"-"`).
 * - No pisa la selección de `<select>` si ya coincide.
 */
function toScalarString(value: unknown): string {
	if (
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean' ||
		typeof value === 'bigint'
	) {
		return String(value);
	}
	return '';
}

export function syncControlValue(
	el: FormControlElement,
	value: unknown,
	groupElements: ReadonlySet<FormControlElement>,
	options?: { skipActiveNumber?: boolean }
): void {
	if (el instanceof HTMLSelectElement) {
		if (el.multiple) {
			const selectedSet = new Set(Array.isArray(value) ? value.map(toScalarString) : []);
			for (const opt of Array.from(el.options)) {
				const shouldSelect = selectedSet.has(opt.value);
				if (opt.selected !== shouldSelect) {
					opt.selected = shouldSelect;
				}
			}
		} else {
			const nextVal = toScalarString(value);
			if (el.value !== nextVal) {
				el.value = nextVal;
			}
		}
		return;
	}

	if (el instanceof HTMLTextAreaElement) {
		const nextVal = toScalarString(value);
		if (el.value !== nextVal) {
			el.value = nextVal;
		}
		return;
	}

	const type = el.type.toLowerCase();
	if (type === 'file') {
		// Jamás asignar `.value = 'algo'` en <input type="file"> (InvalidStateError).
		if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
			if (el.value !== '') {
				el.value = '';
			}
		} else if (typeof DataTransfer !== 'undefined') {
			const fileList = Array.isArray(value)
				? value.filter((item): item is File => item instanceof File)
				: value instanceof File
					? [value]
					: [];
			if (fileList.length === 0) {
				if (el.value !== '') {
					el.value = '';
				}
			} else {
				try {
					const dt = new DataTransfer();
					for (const f of fileList) {
						dt.items.add(f);
					}
					el.files = dt.files;
				} catch {
					// En entornos donde asignar el.files no está soportado, mantener estado en `data`
				}
			}
		}
		return;
	}

	if (type === 'checkbox') {
		const group = getCheckboxGroup(groupElements);
		if (group.length > 1 || Array.isArray(value)) {
			const arr = Array.isArray(value) ? value.map(toScalarString) : [];
			el.checked = arr.includes(el.value);
		} else {
			el.checked = Boolean(value);
		}
		return;
	}

	if (type === 'radio') {
		el.checked = value !== undefined && value !== null && toScalarString(value) === el.value;
		return;
	}

	if (type === 'number' || type === 'range') {
		if (
			options?.skipActiveNumber &&
			typeof document !== 'undefined' &&
			document.activeElement === el
		) {
			return;
		}
		const nextVal =
			typeof value === 'number' && Number.isFinite(value)
				? String(value)
				: typeof value === 'string'
					? value
					: '';
		if (el.value !== nextVal) {
			el.value = nextVal;
		}
		return;
	}

	const nextVal = toScalarString(value);
	if (el.value !== nextVal) {
		el.value = nextVal;
	}
}

export function focusFirstInvalidControl(
	elementsByField: ReadonlyMap<string, ReadonlySet<FormControlElement>>,
	issues: ReadonlyArray<SvexIssue>
): void {
	for (const issue of issues) {
		if (!issue.path || issue.path === '$form') continue;
		const exact = elementsByField.get(issue.path);
		const candidates =
			exact && exact.size > 0 ? exact : elementsByField.get(issue.path.replace(/\.\d+.*$/, ''));
		if (!candidates || candidates.size === 0) continue;

		for (const el of candidates) {
			if (el.isConnected && !el.disabled) {
				el.focus();
				return;
			}
		}
	}
}
