import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
	svexValid,
	svexDeleteFiles,
	svexMessageReturn,
	svexMsg,
	svexReturn
} from 'svexvalid/convex';
import { medioValibotSchema, soloArchivosZodSchema, soloArchivoValibotSchema } from './validators';

const medioIdData = v.object({ id: v.id('test_medios') });

export const listar = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('test_medios'),
			_creationTime: v.number(),
			nombre: v.string(),
			archivoId: v.id('_storage'),
			url: v.union(v.string(), v.null()),
			size: v.number(),
			contentType: v.optional(v.string())
		})
	),
	handler: async (ctx) => {
		const docs = await ctx.db.query('test_medios').order('desc').take(30);
		return await Promise.all(
			docs.map(async (doc) => {
				const [url, meta] = await Promise.all([
					ctx.storage.getUrl(doc.archivoId),
					ctx.db.system.get('_storage', doc.archivoId)
				]);
				return {
					...doc,
					url,
					size: meta?.size ?? 0,
					...(meta?.contentType !== undefined ? { contentType: meta.contentType } : {})
				};
			})
		);
	}
});

export const subir = mutation({
	args: {
		nombre: v.string(),
		archivoId: v.id('_storage')
	},
	returns: svexReturn(medioIdData),
	handler: async (ctx, args) => {
		const res = await svexValid(ctx, medioValibotSchema, args);
		if (!res.ok) return res.error;

		const id = await ctx.db.insert('test_medios', res.data);
		await res.commit();
		return svexMsg('success', 'Imagen subida al instante', { id });
	}
});

/** Caso "solo archivos" (1 archivo sin campos de texto, Valibot). */
export const subirSoloArchivo = mutation({
	args: { archivoId: v.id('_storage') },
	returns: svexReturn(medioIdData),
	handler: async (ctx, args) => {
		const res = await svexValid(ctx, soloArchivoValibotSchema, args);
		if (!res.ok) return res.error;

		const id = await ctx.db.insert('test_medios', {
			nombre: `Solo archivo (${res.data.archivoId.slice(0, 8)})`,
			archivoId: res.data.archivoId
		});
		await res.commit();
		return svexMsg('success', 'Archivo único guardado', { id });
	}
});

/** Caso "solo archivos múltiples" (array de archivos sin campos de texto, Zod v4). */
export const subirLoteSoloArchivosZod = mutation({
	args: { archivosIds: v.array(v.id('_storage')) },
	returns: svexReturn(v.object({ ids: v.array(v.id('test_medios')) })),
	handler: async (ctx, args) => {
		const res = await svexValid(ctx, soloArchivosZodSchema, args);
		if (!res.ok) return res.error;

		const ids = [];
		for (const archivoId of res.data.archivosIds) {
			const id = await ctx.db.insert('test_medios', {
				nombre: `Lote Zod (${archivoId.slice(0, 8)})`,
				archivoId
			});
			ids.push(id);
		}
		await res.commit();
		return svexMsg('success', `${ids.length} archivo(s) guardados`, { ids });
	}
});

export const eliminar = mutation({
	args: { id: v.id('test_medios') },
	returns: svexMessageReturn(medioIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_medios', args.id);
		if (!actual) throw new ConvexError('Archivo no encontrado');

		await svexDeleteFiles(ctx, actual.archivoId);
		await ctx.db.delete('test_medios', args.id);
		return svexMsg('info', 'Archivo eliminado de Convex Storage', { id: args.id });
	}
});
