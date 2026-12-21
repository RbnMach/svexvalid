import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { GenericId } from 'convex/values';
import type {
	SvexFailInput,
	SvexFailRecord,
	SvexFileMetadata,
	SvexIssue,
	SvexValidationPayload
} from '../shared/protocol.js';
import type { SvexSanitizeOptions } from '../shared/sanitize.js';
import type { InferSvexOutput } from '../shared/standard.js';
import type { SvexUploadGuardOptions } from './uploads.js';

export type { SvexFailInput, SvexFailRecord };

export type SvexStorageSystemDoc = {
	_id: string;
	_creationTime?: number;
	contentType?: string;
	sha256?: string;
	size: number;
};

/**
 * Interfaz estructural mínima compatible con cualquier `MutationCtx` generado por Convex
 * sin acoplarse al `DataModel` específico del proyecto del usuario.
 */
export interface SvexMutationCtx {
	db: {
		system: {
			get(table: '_storage', id: GenericId<'_storage'>): Promise<SvexStorageSystemDoc | null>;
		};
	};
	storage: {
		delete(storageId: GenericId<'_storage'>): Promise<void>;
		get?(storageId: GenericId<'_storage'>): Promise<Blob | null>;
	};
	auth?: {
		getUserIdentity(): Promise<{ subject: string } | null>;
	};
}

/**
 * Reemplaza recursivamente `File` por `GenericId<'_storage'>` en el tipo de salida inferido del schema.
 */
export type ReplaceFilesWithStorageIds<T> = T extends File
	? GenericId<'_storage'>
	: T extends ReadonlyArray<infer U>
		? ReplaceFilesWithStorageIds<U>[]
		: T extends Date | RegExp
			? T
			: T extends Record<string, unknown>
				? { [K in keyof T]: ReplaceFilesWithStorageIds<T[K]> }
				: T;

export type SvexStorageIdInput =
	GenericId<'_storage'> | ReadonlyArray<GenericId<'_storage'>> | null | undefined;

export type SvexValidOptions = {
	/** IDs ya asociados en BD al editar (si falla, solo borra los archivos NUEVOS recién subidos; en `res.commit()`, borra los quitados). */
	keepExisting?: SvexStorageIdInput;
	/**
	 * Cómo tratar `keepExisting` cuando los campos de archivo no se envían (`undefined` / omitidos) en `args`:
	 * - `'replace'` (default): la ausencia de archivos en `args` se interpreta como «quitar los archivos previos» en `commit()`.
	 * - `'preserve-when-omitted'`: si no se enviaron archivos nuevos/conservados ni se limpiaron explícitamente (`[]` / `null`),
	 *   conserva intactos los `keepExisting` sin borrarlos de `_storage` (ideal para actualizaciones parciales / `patch`).
	 */
	keepExistingMode?: 'replace' | 'preserve-when-omitted';
	/**
	 * Guardia de propiedad y ciclo de vida conectado a la tabla `svex_upload_guard` (**`true` por defecto**):
	 * - `true` (default): resuelve `ownerId` desde `ctx.auth?.getUserIdentity()?.subject`, valida propiedad,
	 *   reutiliza `detectedMime` cacheado en servidor y garantiza que NUNCA se borren archivos ajenos a `svexvalid`.
	 * - `false`: desactiva el guard (útil si no deseas usar la tabla `svex_upload_guard` en tu `schema.ts`).
	 * - Objeto `SvexUploadGuardOptions`: personaliza `ownerId`, `purpose`, `tableName`, `requireRegistered`, etc.
	 * Solo consulta la tabla si llegan archivos nuevos o existe `keepExisting` (0 coste en formularios sin archivos).
	 */
	guard?: boolean | SvexUploadGuardOptions;
	/** Escape hatch opcional para librerías Standard Schema distintas a Zod/Valibot que no reporten `expected: 'file'`. */
	files?: ReadonlyArray<string>;
	/** Hooks de extensión reservados para storage externo a futuro (v0.2+: S3/RustFS/R2). */
	resolveFile?: (id: string) => Promise<SvexFileMetadata | null>;
	deleteFile?: (id: string) => Promise<void>;
	/**
	 * Si `true` (default), borra de `_storage` los archivos nuevos recién subidos cuando falla la validación.
	 */
	cleanupOnFail?: boolean;
	/**
	 * Hook de seguridad opcional para verificar que el usuario actual es propietario del `storageId`
	 * antes de aceptarlo o borrarlo (previene ataques IDOR / borrado cruzado entre tenants).
	 */
	verifyFileOwnership?: (id: string, meta: SvexFileMetadata) => boolean | Promise<boolean>;
	/**
	 * Hook de seguridad opcional para autorizar específicamente el borrado automático tras fallo.
	 */
	canDeleteFile?: (id: string, meta: SvexFileMetadata) => boolean | Promise<boolean>;
	/**
	 * Ventana máxima en milisegundos desde `_creationTime` para permitir borrado automático al fallar.
	 * Protege archivos antiguos ya consolidados en BD contra borrado accidental o malicioso.
	 */
	maxDeleteAgeMs?: number;
	/**
	 * Inspección real de magic bytes (**`true` por defecto**; pasa `false` para desactivar):
	 * lee los primeros 4096 bytes (o reutiliza `detectedMime` verificado en `svex_upload_guard`) para
	 * bloquear falsificación de `Content-Type` (SVG/HTML/JS/XXE disfrazados), omitiendo `keepExisting` y 0 bytes.
	 */
	sniffMime?: boolean;
	/**
	 * Tope máximo en bytes por archivo para ejecutar `ctx.storage.get()` en `sniffMime` (default: 8 MB),
	 * evitando exceder el límite `fileReadBytes` de transacción en Convex para archivos muy grandes.
	 */
	maxSniffBytes?: number;
	/** Presupuesto total máximo en bytes sumando todos los archivos de la solicitud. */
	maxTotalBytes?: number;
	/** Mensaje personalizado cuando se supera `maxTotalBytes`. */
	maxTotalBytesMessage?: string;
	/**
	 * Mapa opcional `storageId -> sha256Hex` esperado para verificar integridad en tiempo constante
	 * contra el `sha256` medido por Convex `_storage`.
	 */
	expectedSha256?: Readonly<Record<string, string>>;
	/** Mensaje personalizado cuando falla la verificación de integridad SHA-256. */
	sha256MismatchMessage?: string;
	/**
	 * Sanea recursivamente todos los strings de entrada eliminando bytes nulos `\u0000`, caracteres
	 * de control y BiDi overrides antes de validar (**`true` por defecto**; pasa `false` para desactivar).
	 */
	sanitizeStrings?: boolean | SvexSanitizeOptions;
	/** Máximo de archivos inspeccionados por llamada para prevenir DoS (default: `100`). */
	maxFiles?: number;
	/** Máximo de issues devueltos en la respuesta (default: `200`). */
	maxIssues?: number;
	/** Mensaje personalizado cuando un `storageId` no existe en `_storage`. */
	missingFileMessage?: string;
	/** Mensaje personalizado cuando `verifyFileOwnership` rechaza un `storageId`. */
	unauthorizedFileMessage?: string;
};

export type SvexValidFailFn = {
	/** Error general del formulario (`'$form'`). */
	(message: string): Promise<SvexValidationPayload>;
	/** Error personalizado en un campo específico (ej. `res.fail('nombre', 'Ya existe')`). */
	(path: string, message: string): Promise<SvexValidationPayload>;
	/** Errores personalizados en varios campos a la vez (ej. `res.fail({ email: 'En uso', slug: 'Ocupado' })`). */
	(fields: SvexFailRecord): Promise<SvexValidationPayload>;
	/** Lista explícita de issues `SvexIssue[]`. */
	(issues: ReadonlyArray<SvexIssue>): Promise<SvexValidationPayload>;
};

export type SvexValidHandler<Schema extends StandardSchemaV1, TResult> = (
	data: ReplaceFilesWithStorageIds<InferSvexOutput<Schema>>
) => TResult | Promise<TResult>;

export type SvexValidResult<Schema extends StandardSchemaV1> =
	| {
			ok: true;
			data: ReplaceFilesWithStorageIds<InferSvexOutput<Schema>>;
			/**
			 * Confirma el ciclo de vida de archivos tras `db.insert`/`db.patch`:
			 * - Elimina de `_storage` los archivos quitados de `keepExisting` (al editar).
			 * - Marca como `claimed` los archivos aceptados en `svex_upload_guard` (si `guard` está activo).
			 * Idempotente y 0 coste si no hay archivos.
			 */
			commit: () => Promise<void>;
			/**
			 * Falla por regla de negocio (ej. nombre/slug duplicado) sin lanzar excepción:
			 * limpia de `_storage` solo los archivos NUEVOS subidos en esta petición (jamás `keepExisting`),
			 * borra su tracking en `svex_upload_guard` y devuelve `{ __svex: 'validation', issues }` listo para `return`.
			 */
			fail: SvexValidFailFn;
	  }
	| {
			ok: false;
			error: SvexValidationPayload;
	  };

export type SvexSafeValidResult<Schema extends StandardSchemaV1> =
	| {
			ok: true;
			data: InferSvexOutput<Schema>;
	  }
	| {
			ok: false;
			issues: SvexIssue[];
	  };

export type SvexCleanupOptions = {
	deleteFile?: (id: string) => Promise<void>;
};
