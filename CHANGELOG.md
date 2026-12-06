# Changelog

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
