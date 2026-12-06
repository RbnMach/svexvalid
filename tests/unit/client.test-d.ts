import { describe, expectTypeOf, it } from 'vitest';
import type { FunctionReference } from 'convex/server';
import type { GenericId } from 'convex/values';
import * as v from 'valibot';
import { z } from 'zod';
import { svexValid, svexMutation } from '../../src/lib/index.js';

type CrearProductoMutation = FunctionReference<
	'mutation',
	'public',
	{
		nombre: string;
		precio: number;
		imagenesIds?: GenericId<'_storage'>[];
	},
	{ __svex: 'message'; type: 'success'; text: string; data: { id: GenericId<'productos'> } }
>;

type EditarProductoMutation = FunctionReference<
	'mutation',
	'public',
	{
		id: GenericId<'productos'>;
		nombre: string;
		precio: number;
		imagenesIds?: GenericId<'_storage'>[];
	},
	{ __svex: 'message'; type: 'success'; text: string }
>;

type EliminarProductoMutation = FunctionReference<
	'mutation',
	'public',
	{ id: GenericId<'productos'> },
	void
>;

declare const crearRef: CrearProductoMutation;
declare const editarRef: EditarProductoMutation;
declare const eliminarRef: EliminarProductoMutation;

describe('svexvalid client type tests', () => {
	const productoSchema = v.object({
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.file())),
		direccion: v.optional(
			v.object({
				calle: v.string()
			})
		)
	});

	it('rechaza nombres de campo inexistentes en field()', () => {
		const f = svexValid(productoSchema);

		f.field('nombre');
		f.field('precio');
		f.field('imagenesIds');
		f.field('direccion.calle');

		// @ts-expect-error campo inexistente debe fallar en compilación
		f.field('noExiste');

		// @ts-expect-error subcampo inexistente debe fallar en compilación
		f.field('direccion.inexistente');

		expectTypeOf(f.errors.nombre).toEqualTypeOf<string | undefined>();
		expectTypeOf(f.errors.$form).toEqualTypeOf<string | undefined>();
	});

	it('valida compatibilidad entre schema + extra y FunctionArgs<Mutation>', () => {
		const crearSchema = v.object({
			nombre: v.string(),
			precio: v.number(),
			imagenesIds: v.optional(v.array(v.file()))
		});

		// Compatible directamente (File[] -> GenericId<'_storage'>[])
		const fCrear = svexValid(crearSchema, crearRef);
		expectTypeOf(fCrear.result).toEqualTypeOf<
			| { __svex: 'message'; type: 'success'; text: string; data: { id: GenericId<'productos'> } }
			| undefined
		>();

		// Editar requiere extra: { id }
		const prodId = 'prod_1' as GenericId<'productos'>;
		const fEditar = svexValid(crearSchema, editarRef, {
			extra: { id: prodId }
		});
		expectTypeOf(fEditar.pending).toBeBoolean();

		// @ts-expect-error falta `extra: { id }` requerido por editarRef
		svexValid(crearSchema, editarRef);

		const mismatchSchema = v.object({
			nombre: v.string(),
			precio: v.string() // crearRef espera number!
		});

		// @ts-expect-error tipo de precio (string) incompatible con crearRef (number)
		svexValid(mismatchSchema, crearRef);
	});

	it('soporta Zod v4 z.coerce.number() sin degradar a unknown', () => {
		const zodCoerce = z.object({
			nombre: z.string(),
			precio: z.coerce.number()
		});

		const f = svexValid(zodCoerce);
		expectTypeOf(f.data.precio).toEqualTypeOf<number>();
		expectTypeOf(f.data.nombre).toEqualTypeOf<string>();
	});

	it('tipa argumentos de svexMutation y .for()', () => {
		const del = svexMutation(eliminarRef);
		const row = del.for('row_1');
		expectTypeOf(row.run).parameter(0).toEqualTypeOf<{ id: GenericId<'productos'> }>();
		expectTypeOf(row.pending).toBeBoolean();
	});
});
