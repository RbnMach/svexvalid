import * as v from 'valibot';
import { z } from 'zod';

/** Validador Valibot compartido para `productos` (múltiples imágenes). */
export const productoValibotSchema = v.object({
	nombre: v.pipe(v.string('Ingresa un nombre'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
	precio: v.pipe(v.number('Ingresa un precio válido'), v.minValue(0.01, 'Debe ser mayor a 0')),
	imagenesIds: v.optional(
		v.pipe(
			v.array(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
					v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB por imagen')
				)
			),
			v.maxLength(5, 'Máximo 5 imágenes')
		)
	)
});

/** Validador Zod v4 compartido para probar `.max(2)` short-circuit cleanup + archivos reales en Convex. */
export const productoZodSchema = z.object({
	nombre: z.string().trim().min(3, 'Mínimo 3 caracteres'),
	precio: z.number().min(0.01, 'Debe ser mayor a 0'),
	imagenesIds: z
		.array(
			z
				.file('Archivo inválido')
				.mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP')
				.max(2 * 1024 * 1024, 'Máximo 2 MB por imagen')
		)
		.max(2, 'Máximo 2 imágenes')
		.optional()
});

/** Validador Zod v4 para `tareas` (sin archivos -> `svexCheck(schema, input)` con ConvexError). */
export const tareaZodSchema = z.object({
	texto: z.string().trim().min(3, 'Mínimo 3 caracteres').max(120, 'Máximo 120 caracteres'),
	prioridad: z.enum(['alta', 'media', 'baja']).optional(),
	isCompleted: z.boolean()
});

/** Validador Valibot para `svexTestPerfiles` (anidados, 1 archivo, checkbox group, radio, select). */
export const perfilValibotSchema = v.object({
	slug: v.pipe(
		v.string('Slug requerido'),
		v.trim(),
		v.minLength(3, 'Mínimo 3 caracteres'),
		v.regex(/^[a-z0-9-]+$/, 'Solo minúsculas, números y guiones')
	),
	nombre: v.pipe(v.string('Nombre requerido'), v.trim(), v.minLength(2, 'Mínimo 2 caracteres')),
	edad: v.pipe(
		v.number('Edad inválida'),
		v.integer('Debe ser entero'),
		v.minValue(18, 'Mínimo 18 años'),
		v.maxValue(120, 'Máximo 120 años')
	),
	rol: v.picklist(['admin', 'editor', 'viewer'], 'Rol inválido'),
	activo: v.boolean(),
	tags: v.pipe(v.array(v.string()), v.minLength(1, 'Selecciona al menos una etiqueta')),
	direccion: v.object({
		calle: v.pipe(v.string('Calle requerida'), v.trim(), v.minLength(3, 'Calle muy corta')),
		ciudad: v.pipe(v.string('Ciudad requerida'), v.trim(), v.minLength(2, 'Ciudad muy corta'))
	}),
	bio: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300, 'Máximo 300 caracteres'))),
	avatarId: v.optional(
		v.pipe(
			v.file('Avatar inválido'),
			v.mimeType(['image/png', 'image/jpeg', 'image/webp'], 'Solo PNG, JPG o WebP'),
			v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
		)
	)
});

/** Validador Valibot para `svexTestNotas` (controles sueltos sin <form> + adjunto opcional). */
export const notaValibotSchema = v.object({
	titulo: v.pipe(
		v.string('Ingresa un título'),
		v.trim(),
		v.minLength(3, 'Mínimo 3 caracteres'),
		v.maxLength(80, 'Máximo 80 caracteres')
	),
	categoria: v.picklist(['idea', 'bug', 'doc'], 'Elige una categoría válida'),
	detalle: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(240, 'Máximo 240 caracteres'))),
	adjuntoId: v.optional(
		v.pipe(
			v.file('Archivo inválido'),
			v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
			v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB')
		)
	)
});

/** Validador Valibot para `svexTestMedios` (subida instantánea al seleccionar archivo). */
export const medioValibotSchema = v.object({
	nombre: v.pipe(v.string('Nombre requerido'), v.trim(), v.minLength(2, 'Mínimo 2 caracteres')),
	archivoId: v.pipe(
		v.file('Selecciona una imagen'),
		v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
		v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB')
	)
});

/** Validador Valibot de SOLO archivos (1 archivo obligatorio, sin campos de texto). */
export const soloArchivoValibotSchema = v.object({
	archivoId: v.pipe(
		v.file('Selecciona una imagen'),
		v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
		v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB')
	)
});

/** Validador Zod v4 de SOLO archivos (múltiples imágenes, sin campos de texto). */
export const soloArchivosZodSchema = z.object({
	archivosIds: z
		.array(
			z
				.file('Archivo inválido')
				.mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP')
				.max(2 * 1024 * 1024, 'Máximo 2 MB')
		)
		.min(1, 'Sube al menos 1 imagen')
		.max(3, 'Máximo 3 imágenes')
});
