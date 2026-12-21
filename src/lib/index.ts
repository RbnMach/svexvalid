export { svexValid, isConvexFunctionRef } from './client/form.svelte.js';
export { svexUpload, computeFileSha256 } from './client/upload.svelte.js';
export { svexMutation } from './client/mutation.svelte.js';
export {
	configureSvexValid,
	getSvexValidConfig,
	resetSvexValidConfig
} from './client/config.svelte.js';
/**
 * Extensible vía TypeScript Module Augmentation (igual que `App.PageData` en SvelteKit).
 * Si también usas `svexMsg()` en Convex, puedes declarar `SvexRegister` en `'svexvalid/convex'`
 * (se hereda automáticamente aquí) o en ambos entrypoints.
 *
 * @example
 * ```ts
 * declare module 'svexvalid' {
 *   interface SvexRegister {
 *     messageType: 'success' | 'info' | 'warning' | 'error' | 'custom';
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
	type SvexFileMetadata
} from './shared/protocol.js';
export {
	extractStandardIssues,
	type ResolveSchemaInput,
	type InferSvexOutput
} from './shared/standard.js';
export {
	svexSanitizeText,
	svexSanitizeFilename,
	svexSanitizeDeep,
	timingSafeEqualHex,
	timingSafeEqualSha256,
	type SvexSanitizeOptions
} from './shared/sanitize.js';
export type {
	SvexConvexClient,
	SvexUploadProgress,
	SvexUploadContext,
	SvexUploadAdapter,
	SvexUploadMutationRef,
	SvexRegisterUploadMutationRef,
	SvexUploadSource,
	SvexUploadOption,
	SvexUploadOptions,
	SvexUploadController,
	SvexValidateMode,
	SvexClientMessage,
	SvexClientMessageType as SvexMessageType,
	SvexClientMessageMeta as SvexMessageMeta,
	SvexClientMessagePayload as SvexMessagePayload,
	SvexFormError,
	SvexExistingFile,
	SvexFileItem,
	SvexFieldPaths,
	SvexFieldValueAtPath,
	SvexEditableInput,
	SvexEditableValue,
	SvexSetIssuesOptions,
	SvexSafeValidFailure,
	SvexFailRecord,
	SvexFailInput,
	SvexSubmitFailFn,
	SvexSubmitContext,
	SvexClientSubmitHandler,
	SvexResolvedHandlerResult,
	SvexErrorsProxy,
	SvexFieldProps,
	SvexRadioFieldProps,
	SvexValidateResult,
	SvexSubmitResult,
	SvexNormalizedOutput,
	SvexMissingMutationArgs,
	SvexExtraValue,
	SvexFieldValidatorContext,
	SvexFieldValidator,
	SvexBaseFormOptions,
	SvexFormOptions,
	SvexFormForOverrides,
	SvexFormStateAndActions,
	SvexFormElementHandle,
	SvexFormController,
	SvexMutationOptions,
	SvexMutationController,
	SvexGlobalConfig,
	InferFormInput,
	InferFormOutput
} from './client/types.js';
