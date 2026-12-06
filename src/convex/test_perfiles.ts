import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
	svexValid,
	svexDeleteFiles,
	svexMessageReturn,
	svexMsg,
	svexReturn
} from 'svexvalid/convex';
import { perfilValibotSchema } from './validators';

const perfilIdData = v.object({ id: v.id('test_perfiles') });

export const listar = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('test_perfiles'),
			_creationTime: v.number(),
			slug: v.string(),
			nombre: v.string(),
			edad: v.number(),
			rol: v.union(v.literal('admin'), v.literal('editor'), v.literal('viewer')),
			activo: v.boolean(),
			tags: v.array(v.string()),
			direccion: v.object({ calle: v.string(), ciudad: v.string() }),
			bio: v.optional(v.string()),
			avatarId: v.optional(v.id('_storage')),
			avatarUrl: v.union(v.string(), v.null()),
			ownerId: v.optional(v.string())
		})
	),
	handler: async (ctx) => {
		const docs = await ctx.db.query('test_perfiles').order('desc').take(50);
		return await Promise.all(
			docs.map(async (doc) => ({
				...doc,
				avatarUrl: doc.avatarId ? await ctx.storage.getUrl(doc.avatarId) : null
			}))
		);
	}
});

export const slugDisponible = query({
	args: { slug: v.string() },
	returns: v.boolean(),
	handler: async (ctx, args) => {
		const existing = await ctx.db
			.query('test_perfiles')
			.withIndex('by_slug', (q) => q.eq('slug', args.slug.trim()))
			.first();
		return existing === null;
	}
});

export const crear = mutation({
	args: {
		slug: v.string(),
		nombre: v.string(),
		edad: v.number(),
		rol: v.union(v.literal('admin'), v.literal('editor'), v.literal('viewer')),
		activo: v.boolean(),
		tags: v.array(v.string()),
		direccion: v.object({ calle: v.string(), ciudad: v.string() }),
		bio: v.optional(v.string()),
		avatarId: v.optional(v.id('_storage')),
		ownerId: v.optional(v.string())
	},
	returns: svexReturn(perfilIdData),
	handler: async (ctx, args) => {
		const identity = await ctx.auth.getUserIdentity();
		const effectiveOwner = identity?.subject ?? args.ownerId;

		const res = await svexValid(ctx, perfilValibotSchema, args, {
			...(args.ownerId ? { guard: { ownerId: args.ownerId } } : {})
		});
		if (!res.ok) return res.error;

		const dup = await ctx.db
			.query('test_perfiles')
			.withIndex('by_slug', (q) => q.eq('slug', res.data.slug))
			.first();
		if (dup) return await res.fail('slug', 'Este slug ya está en uso');

		const id = await ctx.db.insert('test_perfiles', {
			slug: res.data.slug,
			nombre: res.data.nombre,
			edad: res.data.edad,
			rol: res.data.rol,
			activo: res.data.activo,
			tags: res.data.tags,
			direccion: res.data.direccion,
			...(res.data.bio !== undefined ? { bio: res.data.bio } : {}),
			...(res.data.avatarId !== undefined ? { avatarId: res.data.avatarId } : {}),
			...(effectiveOwner !== undefined ? { ownerId: effectiveOwner } : {})
		});

		await res.commit();
		return svexMsg('success', 'Perfil creado', { id });
	}
});

export const editar = mutation({
	args: {
		id: v.id('test_perfiles'),
		slug: v.string(),
		nombre: v.string(),
		edad: v.number(),
		rol: v.union(v.literal('admin'), v.literal('editor'), v.literal('viewer')),
		activo: v.boolean(),
		tags: v.array(v.string()),
		direccion: v.object({ calle: v.string(), ciudad: v.string() }),
		bio: v.optional(v.string()),
		avatarId: v.optional(v.id('_storage')),
		ownerId: v.optional(v.string())
	},
	returns: svexReturn(perfilIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_perfiles', args.id);
		if (!actual) throw new ConvexError('Perfil no encontrado');

		const res = await svexValid(ctx, perfilValibotSchema, args, {
			keepExisting: actual.avatarId,
			...(args.ownerId ? { guard: { ownerId: args.ownerId } } : {})
		});
		if (!res.ok) return res.error;

		await ctx.db.patch('test_perfiles', args.id, {
			slug: res.data.slug,
			nombre: res.data.nombre,
			edad: res.data.edad,
			rol: res.data.rol,
			activo: res.data.activo,
			tags: res.data.tags,
			direccion: res.data.direccion,
			bio: res.data.bio,
			avatarId: res.data.avatarId
		});

		await res.commit();
		return svexMsg('success', 'Perfil actualizado', { id: args.id });
	}
});

export const eliminar = mutation({
	args: { id: v.id('test_perfiles') },
	returns: svexMessageReturn(perfilIdData),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('test_perfiles', args.id);
		if (!actual) throw new ConvexError('Perfil no encontrado');

		await svexDeleteFiles(ctx, actual.avatarId);
		await ctx.db.delete('test_perfiles', args.id);
		return svexMsg('info', 'Perfil eliminado', { id: args.id });
	}
});
