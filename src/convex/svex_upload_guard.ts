import { v } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import { svexPurgeOrphanUploads, svexRegisterUpload } from 'svexvalid/convex';

const svexPurgeResultValidator = v.object({
	purgedCount: v.number(),
	storageIds: v.array(v.string())
});

export const generarUrlSubida = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		return await ctx.storage.generateUploadUrl();
	}
});

export const registrarSubida = mutation({
	args: {
		storageId: v.id('_storage'),
		ownerId: v.optional(v.string()),
		purpose: v.optional(v.string()),
		filename: v.optional(v.string())
	},
	returns: v.null(),
	handler: async (ctx, args) => {
		const identity = await ctx.auth.getUserIdentity();
		const effectiveOwner = identity?.subject ?? args.ownerId;
		// Lee automáticamente size, sha256, declaredMime y detectedMime (magic bytes) en servidor
		await svexRegisterUpload(ctx, {
			storageId: args.storageId,
			ownerId: effectiveOwner,
			purpose: args.purpose,
			filename: args.filename
		});
		return null;
	}
});

export const listarRecientes = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('svex_upload_guard'),
			_creationTime: v.number(),
			storageId: v.id('_storage'),
			ownerId: v.optional(v.string()),
			purpose: v.optional(v.string()),
			status: v.union(v.literal('pending'), v.literal('claimed')),
			createdAt: v.number(),
			claimedAt: v.optional(v.number()),
			existsInStorage: v.boolean(),
			size: v.optional(v.number()),
			sha256: v.optional(v.string()),
			declaredMime: v.optional(v.string()),
			detectedMime: v.optional(v.string()),
			filename: v.optional(v.string()),
			contentType: v.optional(v.string())
		})
	),
	handler: async (ctx) => {
		const docs = await ctx.db.query('svex_upload_guard').order('desc').take(25);
		return await Promise.all(
			docs.map(async (doc) => {
				const meta = await ctx.db.system.get('_storage', doc.storageId);
				return {
					...doc,
					existsInStorage: meta !== null,
					size: doc.size ?? meta?.size,
					...(meta?.contentType !== undefined ? { contentType: meta.contentType } : {})
				};
			})
		);
	}
});

export const existeEnStorage = query({
	args: { storageId: v.id('_storage') },
	returns: v.boolean(),
	handler: async (ctx, args) => {
		const doc = await ctx.db.system.get('_storage', args.storageId);
		return doc !== null;
	}
});

export const obtenerMetaStorage = query({
	args: { storageId: v.id('_storage') },
	returns: v.union(
		v.null(),
		v.object({
			size: v.number(),
			contentType: v.optional(v.string()),
			sha256: v.string()
		})
	),
	handler: async (ctx, args) => {
		const doc = await ctx.db.system.get('_storage', args.storageId);
		if (!doc) return null;
		return {
			size: doc.size,
			...(doc.contentType !== undefined ? { contentType: doc.contentType } : {}),
			sha256: doc.sha256
		};
	}
});

export const purgarHuerfanos = internalMutation({
	args: {
		olderThanMs: v.optional(v.number()),
		batchSize: v.optional(v.number())
	},
	returns: svexPurgeResultValidator,
	handler: async (ctx, args) => {
		return await svexPurgeOrphanUploads(ctx, {
			olderThanMs: args.olderThanMs,
			batchSize: args.batchSize
		});
	}
});

export const purgarHuerfanosPrueba = mutation({
	args: {
		olderThanMs: v.optional(v.number()),
		batchSize: v.optional(v.number())
	},
	returns: svexPurgeResultValidator,
	handler: async (ctx, args) => {
		return await svexPurgeOrphanUploads(ctx, {
			olderThanMs: args.olderThanMs ?? 0,
			batchSize: args.batchSize ?? 50
		});
	}
});
