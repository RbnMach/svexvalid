export {
	createSvex,
	svexValid,
	svexDeleteFiles,
	svexSafeValid,
	type SvexServerToolkit
} from './check.js';
export {
	svexReturn,
	svexMessageReturn,
	svexSimpleMessageReturn,
	svexValidationReturn,
	svexPurgeOrphansReturn
} from './validators.js';
export { svexFail, svexFailForm, svexFailIssues } from './fail.js';
export { svexMsg, type SvexMsgOptions } from './message.js';
export { svexCleanupFiles, SvexVirtualFile, createVirtualFile } from './files.js';
export {
	DEFAULT_UPLOADS_TABLE,
	DEFAULT_MAX_UNREGISTERED_AGE_MS,
	svexUploadGuardTableFields,
	svexUploadGuardTable,
	svexTables,
	svexRegisterUploadArgs,
	svexRegisterUpload,
	svexCreateUploadGuard,
	svexPurgeOrphanUploads,
	svexFileResponseHeaders,
	type SvexUploadRecord,
	type SvexUploadGuardMutationCtx,
	type SvexRegisterUploadParams,
	type SvexRegisterUploadResult,
	type SvexUploadGuardOptions,
	type SvexUploadGuard,
	type SvexPurgeOrphansOptions,
	type SvexFileResponseHeadersOptions
} from './uploads.js';
/**
 * Extensible vía TypeScript Module Augmentation (igual que `App.PageData` en SvelteKit).
 * Las propiedades declaradas aquí se heredan automáticamente en el entrypoint cliente `'svexvalid'`.
 *
 * @example
 * ```ts
 * declare module 'svexvalid/convex' {
 *   interface SvexRegister {
 *     messageType: 'success' | 'info' | 'warning' | 'error';
 *     messageMeta: { description?: string; duration?: number };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface SvexRegister {}

export {
	isSvexValidationError,
	isSvexMessage,
	type SvexIssue,
	type SvexValidationPayload,
	type SvexMessageType,
	type SvexMessageMeta,
	type SvexMessagePayload,
	type SvexFileMetadata
} from '../shared/protocol.js';
export {
	extractStandardIssues,
	type ResolveSchemaInput,
	type InferSvexOutput
} from '../shared/standard.js';
export {
	detectMimeFromBytes,
	normalizeMimeType,
	isDangerousWebMime,
	isSniffableBinaryMime,
	isSafeInlineImageMime,
	resolveSniffedMime
} from '../shared/mime.js';
export {
	svexSanitizeText,
	svexSanitizeFilename,
	svexSanitizeDeep,
	timingSafeEqualHex,
	timingSafeEqualSha256,
	type SvexSanitizeOptions
} from '../shared/sanitize.js';
export type {
	SvexStorageSystemDoc,
	SvexMutationCtx,
	ReplaceFilesWithStorageIds,
	SvexStorageIdInput,
	SvexFailRecord,
	SvexFailInput,
	SvexValidFailFn,
	SvexValidHandler,
	SvexValidOptions,
	SvexValidResult,
	SvexSafeValidResult,
	SvexCleanupOptions
} from './types.js';
