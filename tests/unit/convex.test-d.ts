import { describe, expectTypeOf, it } from 'vitest';
import type { GenericDataModel, GenericMutationCtx } from 'convex/server';
import type { GenericId } from 'convex/values';
import * as v from 'valibot';
import { z } from 'zod';
import {
	createSvex,
	svexFail,
	svexValid,
	svexMsg,
	svexPurgeOrphansReturn,
	svexReturn,
	type ReplaceFilesWithStorageIds,
	type ResolveSchemaInput,
	type SvexMessagePayload,
	type SvexMessageType,
	type SvexMutationCtx,
	type SvexUploadGuardMutationCtx,
	type SvexValidationPayload
} from '../../src/lib/convex/index.js';

describe('svexvalid/convex type tests', () => {
	it('acepta un GenericMutationCtx real de Convex como SvexMutationCtx y SvexUploadGuardMutationCtx', () => {
		expectTypeOf<GenericMutationCtx<GenericDataModel>>().toExtend<SvexMutationCtx>();
		expectTypeOf<GenericMutationCtx<GenericDataModel>>().toExtend<SvexUploadGuardMutationCtx>();
	});

	it('infiere tipos de salida sin archivos con Valibot y Zod', () => {
		const valibotSchema = v.object({
			nombre: v.string(),
			precio: v.number()
		});

		const zodSchema = z.object({
			nombre: z.string(),
			activo: z.boolean()
		});

		const vPromise = svexValid(valibotSchema, { nombre: 'A', precio: 1 });
		expectTypeOf(vPromise).toEqualTypeOf<Promise<{ nombre: string; precio: number }>>();

		const zPromise = svexValid(zodSchema, { nombre: 'A', activo: true });
		expectTypeOf(zPromise).toEqualTypeOf<Promise<{ nombre: string; activo: boolean }>>();
	});

	it('reemplaza File por GenericId<"_storage"> en svexValid(ctx, schema, args)', () => {
		const schema = v.object({
			nombre: v.string(),
			portada: v.file(),
			galeria: v.optional(v.array(v.file()))
		});

		type Replaced = ReplaceFilesWithStorageIds<{
			nombre: string;
			portada: File;
			galeria?: File[];
		}>;

		expectTypeOf<Replaced>().toEqualTypeOf<{
			nombre: string;
			portada: GenericId<'_storage'>;
			galeria?: GenericId<'_storage'>[];
		}>();

		const run = async (ctx: GenericMutationCtx<GenericDataModel>) => {
			const res = await svexValid(ctx, schema, {
				nombre: 'A',
				portada: 'st_1' as GenericId<'_storage'>
			});
			if (res.ok) {
				expectTypeOf(res.data.nombre).toBeString();
				expectTypeOf(res.data.portada).toEqualTypeOf<GenericId<'_storage'>>();
				expectTypeOf(res.data.galeria).toEqualTypeOf<GenericId<'_storage'>[] | undefined>();
			}
		};
		expectTypeOf(run).toBeFunction();
	});

	it('resuelve z.coerce.* de Zod v4 usando el tipo de salida en lugar de unknown', () => {
		const coerceSchema = z.object({
			precio: z.coerce.number(),
			nombre: z.string()
		});

		type Input = ResolveSchemaInput<typeof coerceSchema>;
		expectTypeOf(coerceSchema).toBeObject();
		expectTypeOf<Input>().toEqualTypeOf<{
			precio: number;
			nombre: string;
		}>();
	});

	it('infiere correctamente data y meta en svexMsg', () => {
		const m1 = svexMsg('Ok');
		expectTypeOf(m1.data).toEqualTypeOf<undefined>();

		const m2 = svexMsg('success', 'Creado', { id: '123' as GenericId<'productos'> });
		expectTypeOf(m2.data).toEqualTypeOf<{ id: GenericId<'productos'> } | undefined>();

		const m3 = svexMsg({
			type: 'info',
			text: 'Info',
			data: 42,
			meta: { duration: 3000 }
		});
		expectTypeOf(m3.data).toEqualTypeOf<number | undefined>();
		expectTypeOf(m3.meta).toEqualTypeOf<{ duration: number } | undefined>();
	});

	it('infiere res.commit(), res.fail(), createSvex y esquemas de solo archivos', () => {
		const svex = createSvex({ guard: true, sniffMime: true });
		const soloArchivo = v.object({ archivoId: v.file() });

		const run = async (ctx: GenericMutationCtx<GenericDataModel>) => {
			const res = await svex.valid(ctx, soloArchivo, {
				archivoId: 'st_1' as GenericId<'_storage'>
			});
			if (res.ok) {
				expectTypeOf(res.data.archivoId).toEqualTypeOf<GenericId<'_storage'>>();
				expectTypeOf(res.commit).toEqualTypeOf<() => Promise<void>>();
				expectTypeOf(res.fail).toBeFunction();
			}
		};
		expectTypeOf(run).toBeFunction();
		expectTypeOf(svexReturn).toBeFunction();
	});

	it('infiere el callback automático de svexValid y las sobrecargas de svexFail', () => {
		const schema = v.object({
			nombre: v.string(),
			portada: v.file()
		});

		const run = async (ctx: GenericMutationCtx<GenericDataModel>) => {
			const result = await svexValid(
				ctx,
				schema,
				{ nombre: 'A', portada: 'st_1' as GenericId<'_storage'> },
				(data) => {
					expectTypeOf(data.nombre).toBeString();
					expectTypeOf(data.portada).toEqualTypeOf<GenericId<'_storage'>>();
					if (data.nombre === 'dup') {
						svexFail({ nombre: 'Duplicado', $form: 'Error' });
					}
					return svexMsg('success', 'OK', { id: 'p_1' });
				}
			);
			expectTypeOf(result).toEqualTypeOf<
				SvexMessagePayload<{ id: string }> | SvexValidationPayload
			>();
		};
		expectTypeOf(run).toBeFunction();
	});

	it('mantiene SvexMessageType estricto por defecto y tipa svexPurgeOrphansReturn + keepExistingMode', () => {
		expectTypeOf<SvexMessageType>().toEqualTypeOf<'success' | 'info' | 'warning' | 'error'>();

		// @ts-expect-error tipo de mensaje no estándar debe fallar si SvexRegister no lo agrega
		svexMsg('custom_unknown', 'Hola');

		expectTypeOf(svexPurgeOrphansReturn.type).toEqualTypeOf<{
			purgedCount: number;
			storageIds: string[];
		}>();

		const optSchema = v.object({
			ref: v.string(),
			archivo: v.optional(v.file())
		});
		const run = async (ctx: GenericMutationCtx<GenericDataModel>) => {
			await svexValid(
				ctx,
				optSchema,
				{ ref: 'ABC' },
				{
					keepExisting: 'st_1' as GenericId<'_storage'>,
					keepExistingMode: 'preserve-when-omitted'
				},
				(data) => {
					expectTypeOf(data.archivo).toEqualTypeOf<GenericId<'_storage'> | undefined>();
					return svexMsg('OK');
				}
			);
		};
		expectTypeOf(run).toBeFunction();
	});
});
