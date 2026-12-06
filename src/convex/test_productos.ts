import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
	svexValid,
	svexDeleteFiles,
	svexMessageReturn,
	svexMsg,
	svexReturn
} from 'svexvalid/convex';
import { productoValibotSchema, productoZodSchema } from './validators';

const productoIdData = v.object({ id: v.id('test_productos') });

export const listar = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('test_productos'),
			_creationTime: v.number(),
			nombre: v.string(),
			precio: v.number(),
			imagenesIds: v.optional(v.array(v.id('_storage'))),
			imagenes: v.array(
				v.object({
					storageId: v.id('_storage'),
					url: v.union(v.string(), v.null()),
					size: v.number(),
					contentType: v.optional(v.string())
				})
			)
		})
	),
	handler: async (ctx) => {
		const docs = await ctx.db.query('test_productos').order('desc').take(50);
		return await Promise.all(
			docs.map(async (doc) => {
				const ids = doc.imagenesIds ?? [];
				const imagenes = await Promise.all(
					ids.map(async (storageId) => {
						const [url, meta] = await Promise.all([
							ctx.storage.getUrl(storageId),
							ctx.db.system.get('_storage', storageId)
						]);
						return {
							storageId,
							url,
							size: meta?.size ?? 0,
							...(meta?.contentType !== undefined ? { contentType: meta.contentType } : {})
						};
					})
				);
				return { ...doc, imagenes };
			})
		);
	}
});

export const crear = mutation({
	args: {
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage'))),
		ownerId: v.optional(v.string()),
		expectedSha256: v.optional(v.record(v.string(), v.string())),
		maxTotalBytes: v.optional(v.number()),
		disableGuard: v.optional(v.boolean())
	},
	returns: svexReturn(productoIdData),
	handler: async (ctx, args) => {
		// guard: true (svex_upload_guard), sniffMime: true y sanitizeStrings: true ya vienen activos por defecto
		const res = await svexValid(ctx, productoValibotSchema, args, {
			...(args.disableGuard
				? { guard: false }
				: args.ownerId
					? { guard: { ownerId: args.ownerId } }
					: {}),
			maxTotalBytes: args.maxTotalBytes ?? 15 * 1024 * 1024,
			expectedSha256: args.expectedSha256
		});
		if (!res.ok) return res.error;

		const existe = await ctx.db
			.query('test_productos')
			.withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
			.first();
		if (existe) return await res.fail('nombre', 'Ya existe un producto con ese nombre');

		const id = await ctx.db.insert('test_productos', {
			nombre: res.data.nombre,
			precio: res.data.precio,
			...(res.data.imagenesIds?.length ? { imagenesIds: res.data.imagenesIds } : {})
		});

		await res.commit();
		return svexMsg('success', 'Producto registrado', { id });
	}
});

/** Variante usando Zod v4 real (`productoZodSchema` con `.max(2)`). */
export const crearZod = mutation({
	args: {
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage'))),
		ownerId: v.optional(v.string()),
		maxTotalBytes: v.optional(v.number())
	},
	returns: svexReturn(productoIdData),
	handler: async (ctx, args) => {
		const res = await svexValid(ctx, productoZodSchema, args, {
			...(args.ownerId ? { guard: { ownerId: args.ownerId } } : {}),
			maxTotalBytes: args.maxTotalBytes
		});
		if (!res.ok) return res.error;

		const id = await ctx.db.insert('test_productos', {
			nombre: res.data.nombre,
			precio: res.data.precio,
			...(res.data.imagenesIds?.length ? { imagenesIds: res.data.imagenesIds } : {})
		});

		await res.commit();
		return svexMsg('success', 'Producto Zod registrado', { id });
	}
});

export const editar = mutation({
	args: {
		id: v.id('test_productos'),
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage'))),
		ownerId: v.optional(v.string())
	},
	returns: svexReturn(productoIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_productos', args.id);
		if (!actual) throw new ConvexError('Producto no encontrado');

		const res = await svexValid(ctx, productoValibotSchema, args, {
			keepExisting: actual.imagenesIds,
			...(args.ownerId ? { guard: { ownerId: args.ownerId } } : {})
		});
		if (!res.ok) return res.error;

		const duplicado = await ctx.db
			.query('test_productos')
			.withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
			.first();
		if (duplicado && duplicado._id !== args.id) {
			return await res.fail('nombre', 'Ya existe otro producto con ese nombre');
		}

		await ctx.db.patch('test_productos', args.id, {
			nombre: res.data.nombre,
			precio: res.data.precio,
			imagenesIds: res.data.imagenesIds?.length ? res.data.imagenesIds : undefined
		});

		await res.commit();
		return svexMsg('Producto actualizado');
	}
});

export const eliminar = mutation({
	args: { id: v.id('test_productos') },
	returns: svexMessageReturn(productoIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_productos', args.id);
		if (!actual) throw new ConvexError('Producto no encontrado');

		await svexDeleteFiles(ctx, actual.imagenesIds);
		await ctx.db.delete('test_productos', args.id);
		return svexMsg('info', 'Producto eliminado', { id: args.id });
	}
});
