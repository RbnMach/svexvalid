import { httpRouter } from 'convex/server';
import { type GenericId } from 'convex/values';
import { httpAction } from './_generated/server';
import { detectMimeFromBytes, resolveSniffedMime, svexFileResponseHeaders } from 'svexvalid/convex';

const http = httpRouter();

http.route({
	path: '/svex-file',
	method: 'GET',
	handler: httpAction(async (ctx, request) => {
		const url = new URL(request.url);
		const rawId = url.searchParams.get('storageId');
		if (!rawId) {
			return new Response('Missing storageId', { status: 400 });
		}

		const storageId = rawId as GenericId<'_storage'>;
		let blob: Blob | null;
		try {
			blob = await ctx.storage.get(storageId);
		} catch {
			return new Response('Invalid storageId', { status: 400 });
		}
		if (!blob) {
			return new Response('Not found', { status: 404 });
		}

		// Inspección real de magic bytes incluso si el archivo se subió fuera de svexValid
		const headBuf = await blob.slice(0, 4096).arrayBuffer();
		const detectedMime = detectMimeFromBytes(new Uint8Array(headBuf));
		const effectiveMime = resolveSniffedMime(blob.type, detectedMime);

		const filename = url.searchParams.get('name') ?? 'archivo';
		const inline = url.searchParams.get('inline') === '1';
		const headers = {
			...svexFileResponseHeaders(effectiveMime, filename, { inline }),
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Expose-Headers':
				'Content-Disposition, Content-Security-Policy, X-Content-Type-Options, Cache-Control'
		};

		return new Response(blob, { status: 200, headers });
	})
});

export default http;
