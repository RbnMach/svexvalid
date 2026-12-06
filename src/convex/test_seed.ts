import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { svexMsg } from 'svexvalid/convex';

const DEMO_PRODUCTOS = [
	{ nombre: 'Teclado Mecánico 75% RGB', precio: 119.9 },
	{ nombre: 'Monitor 27" IPS 144Hz', precio: 289.5 },
	{ nombre: 'Mouse Ergonómico Inalámbrico', precio: 54.0 },
	{ nombre: 'Auriculares Estudio USB-C', precio: 89.99 }
] as const;

const DEMO_TAREAS = [
	{
		texto: 'Revisar validación cliente + servidor con Valibot',
		prioridad: 'alta' as const,
		isCompleted: true
	},
	{
		texto: 'Probar modos live, auto, blur y submit fuera de <form>',
		prioridad: 'alta' as const,
		isCompleted: false
	},
	{
		texto: 'Verificar limpieza automática de SVG falsos en Convex Storage',
		prioridad: 'media' as const,
		isCompleted: false
	},
	{
		texto: 'Comprobar sincronización multi-pestaña (hasServerUpdate)',
		prioridad: 'baja' as const,
		isCompleted: false
	}
];

const DEMO_PERFILES = [
	{
		slug: 'ana-dev',
		nombre: 'Ana Morales',
		edad: 29,
		rol: 'admin' as const,
		activo: true,
		tags: ['svelte', 'convex'],
		direccion: { calle: 'Av. Reforma 420', ciudad: 'Ciudad de México' },
		bio: 'Arquitecta frontend trabajando con Svelte 5 y Convex.'
	},
	{
		slug: 'carlos-sec',
		nombre: 'Carlos Vega',
		edad: 34,
		rol: 'editor' as const,
		activo: true,
		tags: ['seguridad', 'typescript'],
		direccion: { calle: 'Calle Serrano 88', ciudad: 'Madrid' },
		bio: 'Especialista en validación de archivos y seguridad en APIs.'
	}
];

const DEMO_NOTAS = [
	{
		titulo: 'Validar inputs fuera de <form> en filtros rápidos',
		categoria: 'doc' as const,
		detalle: 'Cada {...field()} enlaza input, change y focusout sin depender de un formulario HTML.'
	},
	{
		titulo: 'Probar validación parcial por campo',
		categoria: 'idea' as const,
		detalle: 'Usa form.validate(["titulo"]) para validar solo un paso antes de avanzar.'
	},
	{
		titulo: 'Verificar limpieza de adjuntos rechazados',
		categoria: 'bug' as const,
		detalle: 'svexValid inspecciona magic bytes y borra archivos inválidos antes de retornar.'
	}
];

/**
 * Siembra datos realistas de demostración de forma idempotente en la base de pruebas.
 * Conserva registros existentes y solo inserta los que aún no existan.
 */
export const cargarDatosDemo = mutation({
	args: {},
	returns: v.object({
		__svex: v.literal('message'),
		type: v.string(),
		text: v.string(),
		data: v.optional(
			v.object({
				productosCreados: v.number(),
				tareasCreadas: v.number(),
				perfilesCreados: v.number(),
				notasCreadas: v.number()
			})
		)
	}),
	handler: async (ctx) => {
		let productosCreados = 0;
		for (const item of DEMO_PRODUCTOS) {
			const existe = await ctx.db
				.query('test_productos')
				.withIndex('by_nombre', (q) => q.eq('nombre', item.nombre))
				.first();
			if (!existe) {
				await ctx.db.insert('test_productos', {
					nombre: item.nombre,
					precio: item.precio
				});
				productosCreados++;
			}
		}

		const tareasActuales = await ctx.db.query('test_tareas').order('desc').take(100);
		const textosTareas = new Set(tareasActuales.map((t) => t.texto));
		let tareasCreadas = 0;
		for (const tarea of DEMO_TAREAS) {
			if (!textosTareas.has(tarea.texto)) {
				await ctx.db.insert('test_tareas', {
					texto: tarea.texto,
					prioridad: tarea.prioridad,
					isCompleted: tarea.isCompleted
				});
				tareasCreadas++;
			}
		}

		let perfilesCreados = 0;
		for (const perfil of DEMO_PERFILES) {
			const existe = await ctx.db
				.query('test_perfiles')
				.withIndex('by_slug', (q) => q.eq('slug', perfil.slug))
				.first();
			if (!existe) {
				await ctx.db.insert('test_perfiles', {
					slug: perfil.slug,
					nombre: perfil.nombre,
					edad: perfil.edad,
					rol: perfil.rol,
					activo: perfil.activo,
					tags: [...perfil.tags],
					direccion: { ...perfil.direccion },
					bio: perfil.bio
				});
				perfilesCreados++;
			}
		}

		const notasActuales = await ctx.db.query('test_notas').order('desc').take(100);
		const titulosNotas = new Set(notasActuales.map((n) => n.titulo));
		let notasCreadas = 0;
		for (const nota of DEMO_NOTAS) {
			if (!titulosNotas.has(nota.titulo)) {
				await ctx.db.insert('test_notas', {
					titulo: nota.titulo,
					categoria: nota.categoria,
					detalle: nota.detalle
				});
				notasCreadas++;
			}
		}

		const total = productosCreados + tareasCreadas + perfilesCreados + notasCreadas;
		const texto =
			total > 0
				? `Datos demo listos (+${productosCreados} productos, +${tareasCreadas} tareas, +${perfilesCreados} perfiles, +${notasCreadas} notas)`
				: 'Todos los datos demo ya estaban cargados en la base de datos';

		return svexMsg('success', texto, {
			productosCreados,
			tareasCreadas,
			perfilesCreados,
			notasCreadas
		});
	}
});
