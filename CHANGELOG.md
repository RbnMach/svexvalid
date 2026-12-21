# Changelog

## 0.2.0

### Añadido

- **Soporte nativo `async` para endpoints SvelteKit (`+server.ts`) y APIs externas (`svexValid(schema, async (data, ctx) => ..., options?)`):**
  - Nuevo 2.º argumento opcional de tipo función asíncrona en `svexValid(...)` (también compatible con `onSuccess` devolviendo `Promise<void>` en modo cliente sin Convex).
  - `f.pending` permanece en `true` durante toda la operación asíncrona, previene envíos concurrentes y **no** ejecuta `resetOnSuccess` si el handler falla, lanza excepción o aplica errores de validación.
  - Detección automática de respuestas `{ __svex: 'validation', issues }`, `{ ok: false, issues }` (salida directa de `svexSafeValid`) y mensajes `{ __svex: 'message', ... }` (`svexMsg`).
  - `SvexSubmitContext` ahora expone `ctx.setIssues(issues, options?)`, `ctx.setError(field, message)`, `ctx.clearErrors(field?)` y `ctx.fail(...)` (misma ergonomía polimórfica que `svexFail` en servidor).
- **Mapeo por lote `f.setIssues(issues, options?)`:**
  - Permite aplicar directamente el arreglo `issues` de `svexSafeValid(schema, body)` desde cualquier endpoint `+server.ts`, saneando rutas prohibidas, capando a `200` issues, sincronizando `serverErrorFields` y respetando `autoFocusOnError` (`{ focus?: boolean }`).
- **Subidas públicas/anónimas con argumentos de autorización (`uploadArgs` y `registerUploadArgs`):**
  - `SvexUploadMutationRef` ahora acepta mutations de Convex parametrizadas que retornen `string` (no solo `args: {}`).
  - Nuevas opciones `uploadArgs` y `registerUploadArgs` (objeto o getter reactivo `() => ({ ... })`) en `svexValid`, `svexUpload` y `configureSvexValid`, permitiendo autorizar subidas con tokens opacos (`{ registrationId, accessToken }`) sin adaptadores XHR manuales.
- **Actualizaciones parciales seguras con `keepExistingMode: 'preserve-when-omitted'`:**
  - Nueva opción en `svexValid(ctx, schema, args, options)` (`'replace' | 'preserve-when-omitted'`, `'replace'` por defecto para 100 % retrocompatibilidad). Con `'preserve-when-omitted'`, las mutaciones `patch` que omiten un campo `v.optional(v.file())` conservan intactos los archivos existentes en `_storage` al hacer `commit()`, eliminando únicamente cuando se reemplaza o se vacía explícitamente (`[]` / `null`).
- **Validador `svexPurgeOrphansReturn` en `svexvalid/convex`:**
  - Exportado desde `'svexvalid/convex'` para declarar `returns: svexPurgeOrphansReturn` (`v.object({ purgedCount: v.number(), storageIds: v.array(v.string()) })`) directamente en `internalMutation` de limpieza sin inspeccionar archivos `.d.ts`.

### Corregido

- **`SvexMessageType` estricto por defecto (TypeScript 6):**
  - Eliminado el ensanchamiento `| (string & {})` del tipo por defecto de `SvexMessageType`, ahora estrictamente `'success' | 'info' | 'warning' | 'error'` para que el narrowing en `onMessage` funcione sin casts adicionales.
- **`SvexRegister` (Module Augmentation) unificado entre `'svexvalid'` y `'svexvalid/convex'`:**
  - Declarado directamente en ambos entrypoints para que tanto `declare module 'svexvalid'` como `declare module 'svexvalid/convex'` extiendan `messageType` y `messageMeta` sin conflictos de re-exportación ni dependencias de Svelte/DOM en `svexvalid/convex`.

### Documentación

- Actualizadas `LLMS.md`, `README.md` y `README.es.md` con:
  - Retorno de `svexPurgeOrphanUploads` y uso de `svexPurgeOrphansReturn`.
  - Formas discriminadas exactas de `SvexFormError` (`err.type === 'validation' | 'server'`), `SvexClientMessage` y patrón completo de formularios multipaso (`f.validate([...fields])`).
  - Integración con SvelteKit `+server.ts` (`svexSafeValid`), `async` handlers, `f.setIssues(...)`, `keepExistingMode`, inputs flotantes sin `bind:value` (`data-filled`) y imports de entorno para SvelteKit 3 (`$app/env/public`), SvelteKit 2 (`$env/static/public`) y Vite (`import.meta.env.VITE_*`).
  - Receta segura de subidas anónimas autorizadas con token opaco (`uploadArgs` / `registerUploadArgs`) y guía de `SvexRegister`.

## 0.1.0

### Añadido

- **Servidor (`svexvalid/convex`, 0 imports de Svelte ni DOM):**
  - `svexValid(schema, input)` (validación sin archivos con `ConvexError` atómico), `svexValid(ctx, schema, args, [options,] handler)` (forma automática con callback que gestiona limpieza, intercepta `svexFail(...)` y ejecuta `commit()` automáticamente) y `svexValid(ctx, schema, args, options?)` (forma manual con `{ ok, data, commit, fail }`).
  - `svexFail(...)` polimórfico unificado: `svexFail('Error general')`, `svexFail('campo', 'Mensaje')`, `svexFail({ campo1: '...', campo2: '...' })` o `SvexIssue[]` (misma firma en `res.fail(...)`).
  - **Upload Guard (`svex_upload_guard`):** `svexTables`, `svexUploadGuardTable`, `svexRegisterUpload`, `svexRegisterUploadArgs`, `svexCreateUploadGuard`, `svexPurgeOrphanUploads` y `svexDeleteFiles` con protección anti-IDOR, anti-replay, `purpose`, verificación de `size`/`sha256` y protección total de archivos externos no registrados.
  - **Seguridad por defecto:** `sniffMime` de 4 KB con tokenizador HTML5 WHATWG §13.2.5 y validación estructural de cabeceras binarias (`PNG`, `JPEG`, `GIF`, `WebP`, `AVIF`, `MP4`, `PDF`, `ICO`, `BMP`, `TIFF`, `ZIP`, `GZIP`, `WebM`, `OGG`), `sanitizeStrings` (`\u0000`, C0/C1, BiDi, NFC, protección contra prototype pollution/ciclos/DAG), `expectedSha256` en tiempo constante, `maxTotalBytes`, `maxFiles`, `maxIssues` y `svexFileResponseHeaders`.
  - Helpers adicionales: `createSvex`, `svexSafeValid`, `svexCleanupFiles`, `svexFail`, `svexFailForm`, `svexFailIssues`, `svexMsg`, `svexReturn`, `svexMessageReturn`, `svexValidationReturn`, `detectMimeFromBytes`, `resolveSniffedMime`, `normalizeMimeType`, `isDangerousWebMime`, `svexSanitizeText`, `svexSanitizeFilename`, `svexSanitizeDeep`, `timingSafeEqualSha256`.
- **Cliente (`svexvalid`, Svelte 5):**
  - `svexValid` headless compatible con `<form {...f.form}>`, controles sueltos sin `<form>`, solo archivos, validación 100 % cliente sin Convex, modos `'auto' | 'live' | 'blur' | 'submit' | 'eager'`, validadores asíncronos `fieldValidators` con `AbortSignal`, edición con `SvexExistingFile`, `.for(key)` en listas y sincronización en tiempo real (`initial: () => doc`, `hasServerUpdate`, `syncServerData`).
  - `svexUpload` con `XMLHttpRequest`, progreso `{ percent, loaded, total, remaining }`, concurrencia acotada, `abort()`, `registerUpload` y `onUploadRollback`.
  - `svexMutation` con `.for(key)`, guardia contra doble clic y aislamiento de errores en `onSuccess`.
  - `configureSvexValid` (100 % opcional) y `computeFileSha256`.
- **Documentación para IAs y empaquetado:**
  - Guía `LLMS.md` incluida en el paquete npm para agentes de código y LLMs.
  - Exports `.` y `./convex` validados con `@sveltejs/package`, `publint` y `@arethetypeswrong/cli`.
  - Suite completa de pruebas unitarias, de tipos (`tsc`), de navegador en Chromium real (`vitest-browser-svelte`), integración contra Convex en vivo y auditoría ofensiva de seguridad.
