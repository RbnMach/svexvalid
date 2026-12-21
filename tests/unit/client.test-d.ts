import { describe, expectTypeOf, it } from 'vitest';
import type { FunctionReference } from 'convex/server';
import type { GenericId } from 'convex/values';
import * as v from 'valibot';
import { z } from 'zod';
import {
	configureSvexValid,
	svexValid,
	svexMutation,
	svexUpload,
	type SvexClientMessage,
	type SvexIssue,
	type SvexMessageType,
	type SvexValidationPayload
} from '../../src/lib/index.js';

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

	it('mantiene SvexMessageType estricto por defecto (sin string & {}) para narrowing en TS 6', () => {
		expectTypeOf<SvexMessageType>().toEqualTypeOf<'success' | 'info' | 'warning' | 'error'>();
		type ToastKind = 'success' | 'info' | 'warning' | 'error';

		configureSvexValid({
			onMessage: (msg: SvexClientMessage) => {
				const kind: ToastKind =
					msg.type === 'success' || msg.type === 'warning' || msg.type === 'error'
						? msg.type
						: 'info';
				expectTypeOf(kind).toEqualTypeOf<ToastKind>();
			}
		});
	});

	it('infiere handler async de 2.º argumento, setIssues, ctx.fail y excluye fallos de svexSafeValid', () => {
		const regSchema = v.object({
			nombre: v.string(),
			whatsapp: v.string()
		});

		type ApiResponse =
			| { ok: true; registrationId: string; qrUrl: string }
			| { ok: false; code: 'VALIDATION_ERROR'; issues: SvexIssue[] };

		const form = svexValid(
			regSchema,
			async (data, ctx) => {
				await Promise.resolve();
				expectTypeOf(data).toEqualTypeOf<{ nombre: string; whatsapp: string }>();
				expectTypeOf(ctx.setIssues).toBeFunction();
				expectTypeOf(ctx.fail).toBeFunction();

				const res: ApiResponse = { ok: true, registrationId: 'r_1', qrUrl: 'https://qr' };
				if (!res.ok) {
					return res;
				}
				return res;
			},
			{
				onError: (err) => {
					if (err.type === 'validation') {
						expectTypeOf(err.source).toEqualTypeOf<'client' | 'server'>();
						expectTypeOf(err.issues).toEqualTypeOf<SvexIssue[]>();
					} else {
						expectTypeOf(err.type).toEqualTypeOf<'server'>();
						expectTypeOf(err.data).toBeUnknown();
					}
				}
			}
		);

		expectTypeOf(form.result).toEqualTypeOf<
			{ ok: true; registrationId: string; qrUrl: string } | undefined
		>();
		expectTypeOf(form.setIssues).parameter(0).toEqualTypeOf<ReadonlyArray<SvexIssue>>();
		expectTypeOf(form.form.setIssues).parameter(0).toEqualTypeOf<ReadonlyArray<SvexIssue>>();

		// También con retorno SvexValidationPayload
		const form2 = svexValid(
			regSchema,
			async (): Promise<SvexValidationPayload | { saved: number }> => {
				await Promise.resolve();
				return { __svex: 'validation', issues: [] };
			}
		);
		expectTypeOf(form2.result).toEqualTypeOf<{ saved: number } | undefined>();
	});

	it('acepta upload mutations parametrizadas y tipa uploadArgs / registerUploadArgs', () => {
		type ParamUploadMutation = FunctionReference<
			'mutation',
			'public',
			{ registrationId: GenericId<'registrations'>; accessToken: string },
			string
		>;
		type BadReturnUploadMutation = FunctionReference<
			'mutation',
			'public',
			{ registrationId: GenericId<'registrations'> },
			number
		>;
		type ParamRegisterMutation = FunctionReference<
			'mutation',
			'public',
			{
				storageId: GenericId<'_storage'>;
				purpose?: string;
				filename?: string;
				registrationId: GenericId<'registrations'>;
				accessToken: string;
			},
			null
		>;

		const uploadRef = {} as ParamUploadMutation;
		const badUploadRef = {} as BadReturnUploadMutation;
		const registerRef = {} as ParamRegisterMutation;

		const receiptSchema = v.object({
			receiptFileId: v.optional(v.file())
		});
		const submitRef = {} as FunctionReference<
			'mutation',
			'public',
			{ receiptFileId?: GenericId<'_storage'> },
			void
		>;

		const f = svexValid(receiptSchema, submitRef, {
			upload: uploadRef,
			registerUpload: registerRef,
			uploadArgs: () => ({ registrationId: 'r_1', accessToken: 'tok_1' }),
			registerUploadArgs: () => ({ registrationId: 'r_1', accessToken: 'tok_1' })
		});
		expectTypeOf(f.uploading).toBeBoolean();

		const up = svexUpload(uploadRef, {
			uploadArgs: { registrationId: 'r_1', accessToken: 'tok_1' },
			registerUpload: registerRef,
			registerUploadArgs: () => ({ registrationId: 'r_1', accessToken: 'tok_1' })
		});
		expectTypeOf(up.uploading).toBeBoolean();

		// @ts-expect-error mutation que no retorna string debe fallar
		svexUpload(badUploadRef);
	});
});
