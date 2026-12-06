import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
	svexValid,
	svexDeleteFiles,
	svexMessageReturn,
	svexMsg,
	svexReturn
} from 'svexvalid/convex';
import { notaValibotSchema } from './validators';

const notaIdData = v.object({ id: v.id('test_notas') });

export const listar = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('test_notas'),
			_creationTime: v.number(),
			titulo: v.string(),
			categoria: v.union(v.literal('idea'), v.literal('bug'), v.literal('doc')),
			detalle: v.optional(v.string()),
			adjuntoId: v.optional(v.id('_storage')),
			adjuntoUrl: v.union(v.string(), v.null()),
			adjuntoSize: v.optional(v.number())
		})
	),
	handler: async (ctx) => {
		const docs = await ctx.db.query('test_notas').order('desc').take(40);
		return await Promise.all(
			docs.map(async (doc) => {
				if (!doc.adjuntoId) return { ...doc, adjuntoUrl: null };
				const [url, meta] = await Promise.all([
					ctx.storage.getUrl(doc.adjuntoId),
					ctx.db.system.get('_storage', doc.adjuntoId)
				]);
				return {
					...doc,
					adjuntoUrl: url,
					...(meta ? { adjuntoSize: meta.size } : {})
				};
			})
		);
	}
});

export const crear = mutation({
	args: {
		titulo: v.string(),
		categoria: v.union(v.literal('idea'), v.literal('bug'), v.literal('doc')),
		detalle: v.optional(v.string()),
		adjuntoId: v.optional(v.id('_storage'))
	},
	returns: svexReturn(notaIdData),
	handler: async (ctx, args) => {
		const res = await svexValid(ctx, notaValibotSchema, args);
		if (!res.ok) return res.error;

		const id = await ctx.db.insert('test_notas', {
			titulo: res.data.titulo,
			categoria: res.data.categoria,
			...(res.data.detalle ? { detalle: res.data.detalle } : {}),
			...(res.data.adjuntoId ? { adjuntoId: res.data.adjuntoId } : {})
		});

		await res.commit();
		return svexMsg('success', 'Nota guardada sin <form>', { id });
	}
});

export const eliminar = mutation({
	args: { id: v.id('test_notas') },
	returns: svexMessageReturn(notaIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_notas', args.id);
		if (!actual) throw new ConvexError('Nota no encontrada');

		await svexDeleteFiles(ctx, actual.adjuntoId);
		await ctx.db.delete('test_notas', args.id);
		return svexMsg('info', 'Nota eliminada', { id: args.id });
	}
});
