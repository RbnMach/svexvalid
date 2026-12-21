import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { MutationOptions, OptimisticLocalStore } from 'convex/browser';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import type { Attachment } from 'svelte/attachments';
import type { SvexRegister as ConvexSvexRegister } from '../convex/index.js';
import type { ReplaceFilesWithStorageIds } from '../convex/types.js';
import type { SvexRegister as ClientSvexRegister } from '../index.js';
import type {
	SvexDefaultMessageType,
	SvexFailInput,
	SvexFailRecord,
	SvexIssue,
	SvexMessagePayload as SharedSvexMessagePayload,
	SvexValidationPayload
} from '../shared/protocol.js';
import type { InferSvexOutput, ResolveSchemaInput } from '../shared/standard.js';

export type SvexClientMessageType = ClientSvexRegister extends {
	messageType: infer T extends string;
}
	? T
	: ConvexSvexRegister extends { messageType: infer T extends string }
		? T
		: SvexDefaultMessageType;

export type SvexClientMessageMeta = ClientSvexRegister extends {
	messageMeta: infer M extends Record<string, unknown>;
}
	? M
	: ConvexSvexRegister extends { messageMeta: infer M extends Record<string, unknown> }
		? M
		: Record<string, unknown>;

export type SvexClientMessagePayload<
	TData = undefined,
	TMeta extends Record<string, unknown> = SvexClientMessageMeta
> = SharedSvexMessagePayload<TData, TMeta, SvexClientMessageType>;

export type { SvexFailInput, SvexFailRecord };

export interface SvexConvexClient {
	mutation<Mutation extends FunctionReference<'mutation'>>(
		mutation: Mutation,
		args: FunctionArgs<Mutation>,
		options?: MutationOptions
	): Promise<Awaited<FunctionReturnType<Mutation>>>;
}

export type SvexUploadProgress = {
	/** Porcentaje redondeado 0..100. */
	percent: number;
	/** Bytes subidos hasta el momento. */
	loaded: number;
	/** Bytes totales a subir. */
	total: number;
	/** Bytes restantes (`Math.max(0, total - loaded)`). */
	remaining: number;
};

export type SvexUploadContext = {
	fieldName?: string;
	signal: AbortSignal;
	onProgress: (progress: SvexUploadProgress) => void;
};

/**
 * Interfaz universal de subida:
 * - En v0.1.0 se crea automáticamente cuando pasas una mutation de Convex (`api.productos.generarUrlSubida`).
 * - Acepta también cualquier función custom `(file, ctx) => Promise<string>`, permitiendo
 *   conectar S3 / RustFS / Cloudflare R2 / APIs externas en v0.2+ sin cambios breaking.
 */
export type SvexUploadAdapter = (file: File, ctx: SvexUploadContext) => Promise<string>;

/**
 * Referencia a una mutation de Convex que devuelve la URL firmada de subida.
 * Acepta mutations con o sin argumentos (cuando se combinan con `uploadArgs`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SvexUploadMutationRef = FunctionReference<'mutation', 'public', any, string>;

export type SvexRegisterUploadMutationRef = FunctionReference<'mutation'>;

export type SvexUploadSource = SvexUploadMutationRef | SvexUploadAdapter;

export type SvexUploadOption<Input extends Record<string, unknown>> =
	SvexUploadSource | Partial<Record<SvexFieldPaths<Input>, SvexUploadSource>>;

export type SvexUploadOptions = {
	/** Cliente Convex explícito (opcional; por defecto usa `useConvexClient()` / `getConvexClient()`). */
	client?: SvexConvexClient;
	/** Número máximo de subidas paralelas en `sendMany` (default: `4`). */
	concurrency?: number;
	/** Tiempo máximo en ms por archivo antes de abortar la subida XHR (default: sin límite). */
	timeoutMs?: number;
	/** Callback si falla o se cancela una subida. */
	onError?: (error: Error) => void;
	/** Argumentos extra opcionales enviados a la mutation `upload` (ej. `{ registrationId, accessToken }`). */
	uploadArgs?: SvexExtraValue<Record<string, unknown>>;
	/**
	 * Mutation opcional de Convex para registrar cada `storageId` recién subido en `svex_upload_guard`
	 * (por defecto hereda `registerUpload` de `configureSvexValid`; pasa `false` para desactivar).
	 */
	registerUpload?: SvexRegisterUploadMutationRef | false;
	/** Argumentos extra opcionales fusionados al invocar `registerUpload` (sin sobrescribir `storageId`). */
	registerUploadArgs?: SvexExtraValue<Record<string, unknown>>;
	/** Etiqueta `purpose` opcional enviada a `registerUpload` (solo se incluye si se define). */
	uploadPurpose?: string;
	/** Si `true`, envía también `filename: file.name` al llamar a `registerUpload` (compatible con `svexRegisterUploadArgs`). */
	sendUploadFilename?: boolean;
	/**
	 * Hook opcional tras subir cada archivo individualmente (ideal para llamar a `svexRegisterUpload`
	 * y vincular el `storageId` al usuario autenticado).
	 */
	onFileUploaded?: (storageId: string, file: File, fieldName?: string) => void | Promise<void>;
	/**
	 * Hook de seguridad opcional: si `sendMany` sube algunos archivos y falla uno posterior,
	 * recibe los `storageId` ya subidos para limpieza opcional.
	 */
	onUploadRollback?: (uploadedStorageIds: string[]) => void | Promise<void>;
};

export interface SvexUploadController {
	readonly uploading: boolean;
	readonly progress: SvexUploadProgress;
	readonly error: string | null;
	send(this: void, file: File, fieldName?: string): Promise<string>;
	sendMany(this: void, files: ReadonlyArray<File>, fieldName?: string): Promise<string[]>;
	abort(this: void): void;
	reset(this: void): void;
}

export type SvexValidateMode = 'live' | 'auto' | 'blur' | 'submit' | 'eager';

export type SvexClientMessage = {
	type: SvexClientMessageType;
	text: string;
	data?: unknown;
	meta?: SvexClientMessageMeta;
};

export type SvexFormError =
	| { type: 'validation'; source: 'client' | 'server'; issues: SvexIssue[]; message: string }
	| { type: 'server'; message: string; data: unknown; raw: unknown };

export type SvexExistingFile = {
	storageId: string;
	url?: string | null;
	name?: string;
	size?: number;
	type?: string;
};

export type SvexFileItem = {
	key: string;
	name: string;
	size: number;
	type: string;
	previewUrl: string | null;
	isNew: boolean;
	storageId?: string;
	file?: File;
	remove(this: void): void;
};

type PrimitiveOrBuiltIn =
	| string
	| number
	| boolean
	| bigint
	| symbol
	| undefined
	| null
	| Date
	| File
	| Blob
	| RegExp
	| ((...args: never[]) => unknown);

export type SvexFieldPaths<T, Depth extends ReadonlyArray<unknown> = []> = Depth['length'] extends 4
	? never
	: T extends PrimitiveOrBuiltIn | ReadonlyArray<unknown>
		? never
		: T extends Record<string, unknown>
			? {
					[K in keyof T & string]: NonNullable<T[K]> extends
						PrimitiveOrBuiltIn | ReadonlyArray<unknown>
						? K
						: K | `${K}.${SvexFieldPaths<NonNullable<T[K]>, [...Depth, unknown]>}`;
				}[keyof T & string]
			: never;

export type SvexFieldValueAtPath<
	T,
	Path extends string
> = Path extends `${infer Head}.${infer Rest}`
	? Head extends keyof T
		? SvexFieldValueAtPath<NonNullable<T[Head]>, Rest>
		: unknown
	: Path extends keyof T
		? T[Path]
		: unknown;

/**
 * Permite que los campos `File` / `File[]` acepten también referencias de archivos existentes en BD al editar.
 */
export type SvexEditableValue<V> = V extends File
	? File | SvexExistingFile | string
	: V extends ReadonlyArray<infer U>
		? SvexEditableValue<U>[]
		: V extends Date | RegExp
			? V
			: V extends Record<string, unknown>
				? { [K in keyof V]: SvexEditableValue<V[K]> }
				: V;

export type SvexEditableInput<Input extends Record<string, unknown>> = {
	[K in keyof Input]: SvexEditableValue<Input[K]>;
};

export type SvexSetIssuesOptions = {
	/** Enfocar el primer control con error (por defecto usa `autoFocusOnError` del formulario/global). */
	focus?: boolean;
};

export type SvexSafeValidFailure = {
	ok: false;
	issues: ReadonlyArray<SvexIssue>;
};

export type SvexSubmitFailFn = {
	/** Error general del formulario (`'$form'`). */
	(message: string): never;
	/** Error personalizado en un campo específico (ej. `ctx.fail('email', 'Ya existe')`). */
	(path: string, message: string): never;
	/** Errores personalizados en varios campos a la vez (ej. `ctx.fail({ email: 'En uso', $form: 'Revisa' })`). */
	(fields: SvexFailRecord): never;
	/** Lista explícita de issues `SvexIssue[]` (ej. devuelta por `svexSafeValid`). */
	(issues: ReadonlyArray<SvexIssue>): never;
};

export type SvexSubmitContext<Input extends Record<string, unknown>> = {
	reset(this: void, nextValues?: Partial<SvexEditableInput<Input>>): void;
	keep(this: void): void;
	load(this: void, record: Partial<SvexEditableInput<Input>>): void;
	setError(
		this: void,
		field: SvexFieldPaths<Input> | '$form' | (string & {}),
		message: string
	): void;
	setIssues(this: void, issues: ReadonlyArray<SvexIssue>, options?: SvexSetIssuesOptions): void;
	clearErrors(this: void, field?: SvexFieldPaths<Input> | '$form' | (string & {})): void;
	fail: SvexSubmitFailFn;
	message: SvexClientMessage | null;
};

export type SvexClientSubmitHandler<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	TResult = void
> = (data: Output, ctx: SvexSubmitContext<Input>) => TResult | Promise<TResult>;

export type SvexResolvedHandlerResult<TResult> = [
	Exclude<Awaited<TResult>, SvexValidationPayload | SvexSafeValidFailure>
] extends [never]
	? undefined
	: Exclude<Awaited<TResult>, SvexValidationPayload | SvexSafeValidFailure>;

export type SvexErrorsProxy<Input extends Record<string, unknown>> = {
	readonly [K in SvexFieldPaths<Input>]?: string;
} & {
	readonly $form?: string;
	readonly all: ReadonlyArray<SvexIssue>;
	of(this: void, field: SvexFieldPaths<Input> | '$form' | (string & {})): string | undefined;
};

export type SvexFieldProps<Value = unknown> = {
	name: string;
	'aria-invalid'?: 'true';
	value?: string | number;
	[key: symbol]: Attachment<HTMLElement>;
} & ([NonNullable<Value>] extends [boolean] ? { checked?: boolean } : unknown);

export type SvexRadioFieldProps = {
	name: string;
	'aria-invalid'?: 'true';
	value: string;
	checked?: boolean;
	[key: symbol]: Attachment<HTMLElement>;
};

export type SvexValidateResult<Output> =
	{ ok: true; data: Output } | { ok: false; issues: SvexIssue[] };

export type SvexSubmitResult<
	Output,
	Mutation extends FunctionReference<'mutation'> | undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> =
	| {
			ok: true;
			data: Mutation extends FunctionReference<'mutation'>
				? Awaited<FunctionReturnType<Mutation>>
				: HandlerResult;
			message: SvexClientMessage | null;
	  }
	| {
			ok: false;
			error: SvexFormError;
	  };

type HasRequiredKeys<T> = {
	[K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K;
}[keyof T] extends never
	? false
	: true;

export type SvexNormalizedOutput<Output extends Record<string, unknown>> =
	ReplaceFilesWithStorageIds<Output>;

export type SvexMissingMutationArgs<
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'>
> = Omit<FunctionArgs<Mutation>, keyof SvexNormalizedOutput<Output>>;

export type SvexExtraValue<T> = T | (() => T | undefined);

export type SvexExtraOption<
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined
> =
	Mutation extends FunctionReference<'mutation'>
		? HasRequiredKeys<SvexMissingMutationArgs<Output, Mutation>> extends true
			? {
					/** Argumentos extra obligatorios requeridos por la mutation de Convex (ej. `{ id }` al editar). */
					extra: SvexExtraValue<
						SvexMissingMutationArgs<Output, Mutation> & Record<string, unknown>
					>;
				}
			: {
					/** Argumentos extra opcionales que se fusionan con el output validado. */
					extra?: SvexExtraValue<Record<string, unknown>>;
				}
		: {
				/** Argumentos extra opcionales. */
				extra?: SvexExtraValue<Record<string, unknown>>;
			};

export type SvexCheckMutationCompatibility<
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'>
> = {
	[
		K in keyof SvexNormalizedOutput<Output> & keyof FunctionArgs<Mutation>
	]: SvexNormalizedOutput<Output>[K] extends FunctionArgs<Mutation>[K]
		? true
		: {
				__svexTypeMismatch: K;
				schemaProduces: SvexNormalizedOutput<Output>[K];
				mutationExpects: FunctionArgs<Mutation>[K];
			};
}[keyof SvexNormalizedOutput<Output> & keyof FunctionArgs<Mutation>] extends true
	? Mutation
	: never;

export type SvexFieldValidatorContext<Input extends Record<string, unknown>> = {
	signal: AbortSignal;
	data: SvexEditableInput<Input>;
};

export type SvexFieldValidator<Input extends Record<string, unknown>, Value = unknown> = (
	value: Value,
	ctx: SvexFieldValidatorContext<Input>
) => Promise<string | null | undefined> | string | null | undefined;

export type SvexBaseFormOptions<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> = {
	/** Valores iniciales: objeto plano o función reactiva `() => doc` (compatible con SSR `convexLoad` y tiempo real). */
	initial?:
		| Partial<SvexEditableInput<Input>>
		| (() => Partial<SvexEditableInput<Input>> | null | undefined);

	/**
	 * Cómo subir los campos `File` / `File[]`:
	 * - Mutation de Convex directa: `upload: api.productos.generarUrlSubida`
	 * - Mapa por campo: `upload: { portada: api.a.url, manual: api.b.url }`
	 * - Función adaptadora custom: `upload: async (file, { onProgress, signal }) => id`
	 */
	upload?: SvexUploadOption<Input>;

	/** Concurrencia máxima al subir múltiples archivos (default: global o `4`). */
	uploadConcurrency?: number;

	/** Timeout en ms por archivo subido (opcional). */
	uploadTimeoutMs?: number;

	/** Presupuesto total máximo en bytes de todos los archivos del formulario (validado ANTES de subir). */
	maxTotalBytes?: number;

	/** Mensaje personalizado si se supera `maxTotalBytes`. */
	maxTotalBytesMessage?: string;

	/** Argumentos extra opcionales enviados a la mutation `upload` (objeto o getter `() => ({ ... })`). */
	uploadArgs?: SvexExtraValue<Record<string, unknown>>;

	/**
	 * Mutation opcional de Convex para registrar automáticamente cada archivo subido en `svex_upload_guard`
	 * (hereda `registerUpload` de `configureSvexValid`; pasa `false` para desactivar en este formulario).
	 */
	registerUpload?: SvexRegisterUploadMutationRef | false;

	/** Argumentos extra opcionales fusionados al invocar `registerUpload` (objeto o getter `() => ({ ... })`). */
	registerUploadArgs?: SvexExtraValue<Record<string, unknown>>;

	/** Etiqueta `purpose` opcional enviada a `registerUpload` (solo se incluye si se define). */
	uploadPurpose?: string;

	/** Si `true`, envía también `filename: file.name` al llamar a `registerUpload` (hereda de `configureSvexValid`). */
	sendUploadFilename?: boolean;

	/** Hook opcional tras subir cada archivo (ideal para telemetría o lógica extra). */
	onFileUploaded?: (storageId: string, file: File, fieldName?: string) => void | Promise<void>;

	/** Callback de rollback si fallan subidas parciales de múltiples archivos. */
	onUploadRollback?: (uploadedStorageIds: string[]) => void | Promise<void>;

	/** Cliente Convex explícito (opcional; por defecto usa `useConvexClient()` / `getConvexClient()`). */
	client?: SvexConvexClient;

	/** Momento de validación en cliente (estático o getter reactivo `() => mode`; default: global o `'auto'`). */
	validateOn?: SvexValidateMode | (() => SvexValidateMode);

	/** Debounce en ms para modo `'live'` / `'auto'` en campos de texto (estático o getter reactivo; default: `300`). */
	debounce?: number | (() => number);

	/** Debounce personalizado por campo en ms (sobrescribe `debounce`). */
	debounceByField?: Partial<Record<SvexFieldPaths<Input>, number>>;

	/**
	 * Validadores asíncronos (o síncronos) por campo con `AbortSignal` automático:
	 * cada nueva pulsación cancela la ejecución pendiente previa de ese campo.
	 */
	fieldValidators?: {
		[K in SvexFieldPaths<Input>]?: SvexFieldValidator<Input, SvexFieldValueAtPath<Input, K>>;
	};

	/** Enfocar el primer campo inválido al fallar validación en submit (default: `true`). */
	autoFocusOnError?: boolean;

	/**
	 * Reset automático tras éxito si `onSuccess` no llamó a `reset()`, `keep()` ni `load()`:
	 * - `true` por defecto en creación; `false` por defecto en edición (`initial` reactivo o `.for()`).
	 */
	resetOnSuccess?: boolean;

	/** Hook opcional tras validar en cliente y antes de invocar la mutation (escape hatch). */
	beforeSubmit?: (
		values: SvexNormalizedOutput<Output>
	) => Promise<Record<string, unknown>> | Record<string, unknown>;

	/** Actualización optimista opcional de Convex (`localStore`). */
	optimistic?: Mutation extends FunctionReference<'mutation'>
		? (localStore: OptimisticLocalStore, args: FunctionArgs<Mutation>) => void
		: never;

	/** Callback unificado de mensajes (`svexMsg` y `ConvexError`), ideal para toasts. */
	onMessage?: (message: SvexClientMessage) => void;

	/** Se ejecuta tras completarse la mutation o handler con el retorno tipado. */
	onSuccess?: Mutation extends FunctionReference<'mutation'>
		? (
				result: Awaited<FunctionReturnType<Mutation>>,
				ctx: SvexSubmitContext<Input>
			) => void | Promise<void>
		: (result: HandlerResult, ctx: SvexSubmitContext<Input>) => void | Promise<void>;

	/** Se ejecuta ante errores de validación (cliente/servidor) o errores de servidor/red. */
	onError?: (error: SvexFormError, ctx: SvexSubmitContext<Input>) => void;
};

export type SvexFormOptions<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> = SvexBaseFormOptions<Input, Output, Mutation, HandlerResult> & SvexExtraOption<Output, Mutation>;

export type SvexFormForOverrides<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> = Partial<SvexBaseFormOptions<Input, Output, Mutation, HandlerResult>> & {
	extra?: SvexExtraValue<Record<string, unknown>>;
};

export interface SvexFormStateAndActions<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> {
	readonly pending: boolean;
	readonly uploading: boolean;
	readonly dirty: boolean;
	readonly dirtyFields: Readonly<Record<string, boolean>>;
	readonly touchedFields: Readonly<Record<string, boolean>>;
	readonly submitted: boolean;
	readonly valid: boolean;
	readonly hasServerUpdate: boolean;
	readonly message: SvexClientMessage | null;
	readonly result:
		| (Mutation extends FunctionReference<'mutation'>
				? Awaited<FunctionReturnType<Mutation>>
				: HandlerResult)
		| undefined;
	readonly serverError: string | null;
	progress(this: void, field?: SvexFieldPaths<Input>): SvexUploadProgress;
	abortUpload(this: void): void;
	preview(this: void, field: SvexFieldPaths<Input>): string | null;
	files(this: void, field: SvexFieldPaths<Input>): SvexFileItem[];
	validate(
		this: void,
		fields?: ReadonlyArray<SvexFieldPaths<Input>>
	): Promise<SvexValidateResult<Output>>;
	submit(
		this: void,
		overrideValues?: Partial<SvexEditableInput<Input>>
	): Promise<SvexSubmitResult<Output, Mutation, HandlerResult>>;
	reset(this: void, nextValues?: Partial<SvexEditableInput<Input>>): void;
	keep(this: void): void;
	load(this: void, record: Partial<SvexEditableInput<Input>>): void;
	syncServerData(this: void): void;
	setError(
		this: void,
		field: SvexFieldPaths<Input> | '$form' | (string & {}),
		message: string
	): void;
	setIssues(this: void, issues: ReadonlyArray<SvexIssue>, options?: SvexSetIssuesOptions): void;
	clearErrors(this: void, field?: SvexFieldPaths<Input> | '$form' | (string & {})): void;
}

export type SvexFormElementHandle<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> = {
	[key: symbol]: Attachment<HTMLFormElement>;
} & SvexFormStateAndActions<Input, Output, Mutation, HandlerResult>;

export interface SvexFormController<
	Input extends Record<string, unknown>,
	Output extends Record<string, unknown>,
	Mutation extends FunctionReference<'mutation'> | undefined = undefined,
	HandlerResult = Mutation extends FunctionReference<'mutation'>
		? Awaited<FunctionReturnType<Mutation>>
		: Output
> extends SvexFormStateAndActions<Input, Output, Mutation, HandlerResult> {
	readonly form: SvexFormElementHandle<Input, Output, Mutation, HandlerResult>;
	readonly data: SvexEditableInput<Input>;
	readonly errors: SvexErrorsProxy<Input>;
	field<K extends SvexFieldPaths<Input>>(
		this: void,
		name: K
	): SvexFieldProps<SvexFieldValueAtPath<Input, K>>;
	field<K extends SvexFieldPaths<Input>>(
		this: void,
		name: K,
		radioValue: string
	): SvexRadioFieldProps;
	for(
		this: void,
		key: string | number,
		overrides?: SvexFormForOverrides<Input, Output, Mutation, HandlerResult>
	): SvexFormController<Input, Output, Mutation, HandlerResult>;
	destroy(this: void): void;
}

export type SvexMutationOptions<Mutation extends FunctionReference<'mutation'>> = {
	/** Schema opcional para validar los argumentos en cliente antes de invocar Convex. */
	schema?: StandardSchemaV1;
	/** Cliente Convex explícito (opcional). */
	client?: SvexConvexClient;
	/** Actualización optimista opcional de Convex (`localStore`). */
	optimistic?: (localStore: OptimisticLocalStore, args: FunctionArgs<Mutation>) => void;
	/** Callback unificado de mensajes (`svexMsg` y `ConvexError`). */
	onMessage?: (message: SvexClientMessage) => void;
	/** Callback tras éxito con el retorno tipado de Convex. */
	onSuccess?: (result: Awaited<FunctionReturnType<Mutation>>) => void;
	/** Callback ante error de validación o error de servidor/red. */
	onError?: (error: SvexFormError) => void;
};

export interface SvexMutationController<Mutation extends FunctionReference<'mutation'>> {
	readonly pending: boolean;
	readonly error: string | null;
	readonly result: Awaited<FunctionReturnType<Mutation>> | undefined;
	readonly message: SvexClientMessage | null;
	run(
		this: void,
		args: FunctionArgs<Mutation>
	): Promise<Awaited<FunctionReturnType<Mutation>> | undefined>;
	for(this: void, key: string | number): SvexMutationController<Mutation>;
	reset(this: void): void;
}

export type SvexGlobalConfig = {
	validateOn?: SvexValidateMode;
	debounce?: number;
	autoFocusOnError?: boolean;
	upload?: SvexUploadSource;
	/** Argumentos extra globales opcionales enviados a `upload`. */
	uploadArgs?: SvexExtraValue<Record<string, unknown>>;
	/** Mutation global opcional para registrar automáticamente cada archivo subido en `svex_upload_guard`. */
	registerUpload?: SvexRegisterUploadMutationRef;
	/** Argumentos extra globales opcionales fusionados al invocar `registerUpload`. */
	registerUploadArgs?: SvexExtraValue<Record<string, unknown>>;
	/** Si `true`, envía `filename: file.name` globalmente al invocar `registerUpload` (requiere `args: svexRegisterUploadArgs`). */
	sendUploadFilename?: boolean;
	uploadConcurrency?: number;
	uploadTimeoutMs?: number;
	client?: SvexConvexClient;
	serverErrorType?: SvexClientMessageType;
	mapServerError?: (error: Error) => SvexClientMessage;
	onMessage?: (message: SvexClientMessage) => void;
	onSuccess?: (
		result: unknown,
		ctx?: SvexSubmitContext<Record<string, unknown>>
	) => void | Promise<void>;
	onError?: (error: SvexFormError, ctx?: SvexSubmitContext<Record<string, unknown>>) => void;
};

export type InferFormInput<Schema extends StandardSchemaV1> =
	ResolveSchemaInput<Schema> extends Record<string, unknown>
		? ResolveSchemaInput<Schema>
		: Record<string, unknown>;

export type InferFormOutput<Schema extends StandardSchemaV1> =
	InferSvexOutput<Schema> extends Record<string, unknown>
		? InferSvexOutput<Schema>
		: Record<string, unknown>;
