import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

// Tabla de la librería (`svex_upload_guard` vía `...svexTables`) + tablas `test_*` exclusivas del banco de pruebas.
export default defineSchema({
	// Managed by svexvalid: tracks pending/claimed user uploads with server-verified metadata (size, sha256, detectedMime)
	// for anti-IDOR ownership checks & safe orphan cleanup (never touches files uploaded directly to Convex outside svexvalid).
	...svexTables,

	// Tablas de prueba del banco interactivo (prefijo `test_`)
	test_tareas: defineTable({
		texto: v.string(),
		prioridad: v.optional(v.union(v.literal('alta'), v.literal('media'), v.literal('baja'))),
		isCompleted: v.boolean()
	}).index('by_prioridad', ['prioridad']),

	test_productos: defineTable({
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage')))
	})
		.index('by_nombre', ['nombre'])
		.index('by_precio', ['precio']),

	test_perfiles: defineTable({
		slug: v.string(),
		nombre: v.string(),
		edad: v.number(),
		rol: v.union(v.literal('admin'), v.literal('editor'), v.literal('viewer')),
		activo: v.boolean(),
		tags: v.array(v.string()),
		direccion: v.object({
			calle: v.string(),
			ciudad: v.string()
		}),
		bio: v.optional(v.string()),
		avatarId: v.optional(v.id('_storage')),
		ownerId: v.optional(v.string())
	})
		.index('by_slug', ['slug'])
		.index('by_owner', ['ownerId']),

	test_notas: defineTable({
		titulo: v.string(),
		categoria: v.union(v.literal('idea'), v.literal('bug'), v.literal('doc')),
		detalle: v.optional(v.string()),
		adjuntoId: v.optional(v.id('_storage'))
	}).index('by_categoria', ['categoria']),

	test_medios: defineTable({
		nombre: v.string(),
		archivoId: v.id('_storage')
	})
});
