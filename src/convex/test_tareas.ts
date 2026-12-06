import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { svexValid, svexMessageReturn, svexMsg, svexSimpleMessageReturn } from 'svexvalid/convex';
import { tareaZodSchema } from './validators';

const tareaIdData = v.object({ id: v.id('test_tareas') });

export const listar = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('test_tareas'),
			_creationTime: v.number(),
			texto: v.string(),
			prioridad: v.optional(v.union(v.literal('alta'), v.literal('media'), v.literal('baja'))),
			isCompleted: v.boolean()
		})
	),
	handler: async (ctx) => {
		return await ctx.db.query('test_tareas').order('desc').take(50);
	}
});

export const crear = mutation({
	args: {
		texto: v.string(),
		prioridad: v.optional(v.union(v.literal('alta'), v.literal('media'), v.literal('baja'))),
		isCompleted: v.boolean()
	},
	returns: svexMessageReturn(tareaIdData),
	handler: async (ctx, args) => {
		// Sobrecarga sin archivos: sanea strings automáticamente y lanza ConvexError con rollback atómico
		const data = await svexValid(tareaZodSchema, args);

		const id = await ctx.db.insert('test_tareas', {
			texto: data.texto,
			...(data.prioridad !== undefined ? { prioridad: data.prioridad } : {}),
			isCompleted: data.isCompleted
		});

		return svexMsg('success', 'Tarea creada', { id });
	}
});

export const editar = mutation({
	args: {
		id: v.id('test_tareas'),
		texto: v.string(),
		prioridad: v.optional(v.union(v.literal('alta'), v.literal('media'), v.literal('baja'))),
		isCompleted: v.boolean()
	},
	returns: svexMessageReturn(tareaIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_tareas', args.id);
		if (!actual) throw new ConvexError('Tarea no encontrada');

		const data = await svexValid(tareaZodSchema, {
			texto: args.texto,
			prioridad: args.prioridad,
			isCompleted: args.isCompleted
		});

		await ctx.db.patch('test_tareas', args.id, {
			texto: data.texto,
			prioridad: data.prioridad,
			isCompleted: data.isCompleted
		});

		return svexMsg('success', 'Tarea actualizada', { id: args.id });
	}
});

export const toggle = mutation({
	args: { id: v.id('test_tareas') },
	returns: svexMessageReturn(v.object({ isCompleted: v.boolean() })),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_tareas', args.id);
		if (!actual) throw new ConvexError('Tarea no encontrada');
		const next = !actual.isCompleted;
		await ctx.db.patch('test_tareas', args.id, { isCompleted: next });
		return svexMsg('info', next ? 'Tarea completada' : 'Tarea reabierta', { isCompleted: next });
	}
});

export const eliminar = mutation({
	args: { id: v.id('test_tareas') },
	returns: svexSimpleMessageReturn,
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_tareas', args.id);
		if (!actual) throw new ConvexError('Tarea no encontrada');
		await ctx.db.delete('test_tareas', args.id);
		return svexMsg('info', 'Tarea eliminada');
	}
});
