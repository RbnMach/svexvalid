# `svexvalid` — Guía Completa para LLMs y Agentes de Código

> **Propósito de este documento:** referencia autocontenida, exacta y libre de ambigüedades para que cualquier IA (Claude, Gemini, GPT, Cursor, Codex, etc.) implemente, integre y valide correctamente aplicaciones con **`svexvalid`** (**Svelte 5 + SvelteKit + Convex + Standard Schema v1: Valibot v1 / Zod v4**).

---

## 1. Reglas de oro (leer primero antes de escribir código)

1. **Dos entrypoints estrictos:**
   - **Frontend Svelte 5:** `import { svexValid, configureSvexValid, svexMutation, svexUpload, computeFileSha256 } from 'svexvalid'`
   - **Backend Convex:** `import { svexValid, svexSafeValid, svexTables, svexRegisterUpload, svexRegisterUploadArgs, svexPurgeOrphanUploads, svexPurgeOrphansReturn, svexDeleteFiles, svexCleanupFiles, svexReturn, svexMessageReturn, svexValidationReturn, svexFail, svexFailForm, svexFailIssues, svexMsg, svexFileResponseHeaders, createSvex, detectMimeFromBytes, resolveSniffedMime } from 'svexvalid/convex'`
   - **NUNCA** importes desde `'svexvalid'` dentro de la carpeta `convex/` (el entrypoint cliente usa runas Svelte 5). `'svexvalid/convex'` tiene **0 imports de Svelte y 0 APIs del DOM**.
2. **Un solo esquema compartido (Standard Schema v1):**
   - Define cada esquema **UNA sola vez** con **Valibot v1+** o **Zod v4+** (100 % TypeScript puro, sin imports de Svelte ni Convex) en `convex/validators/*.ts` (o `src/convex/validators/*.ts`).
   - En el esquema los campos de archivo se declaran SIEMPRE como `v.file()` / `v.array(v.file())` (Valibot) o `z.file()` / `z.array(z.file())` (Zod v4).
   - En cliente `svexvalid` valida `File` reales del navegador, los sube a Convex Storage y envía sus `Id<'_storage'>` a la mutation.
   - En servidor `svexValid(ctx, schema, args)` auto-detecta esos `Id<'_storage'>`, lee metadatos reales de `_storage` + magic bytes, construye `File` virtuales (0 bytes RAM), ejecuta el **mismo schema** y devuelve `res.data` con los `Id<'_storage'>` restaurados y tipados.
3. **Sobrecargas de `svexValid` y `svexFail` unificado en servidor:**
   - **Sin archivos (2 argumentos):** `const data = await svexValid(schema, args);` (lanza `ConvexError` si falla).
   - **Con archivos — forma automática recomendada (callback):**
     ```ts
     return await svexValid(ctx, schema, args, [options,] async (data) => {
     	if (existe) svexFail('nombre', 'Ya existe'); // o svexFail({ a: '...', b: '...' }) o svexFail('Error general')
     	const id = await ctx.db.insert('tabla', data);
     	return svexMsg('success', 'Guardado', { id });
     });
     ```
     - Si la validación falla, el callback **no se ejecuta**, limpia archivos inválidos y devuelve `{ __svex: 'validation', issues }` sin `throw`.
     - Si el callback llama `svexFail(...)`, `svexValid` lo intercepta, limpia los archivos nuevos sin `throw` y devuelve `{ __svex: 'validation', issues }`.
     - Al finalizar el callback sin errores, `svexValid` ejecuta `commit()` automáticamente (marca `claimed` y borra de `_storage` los archivos quitados de `keepExisting`).
     - Declara `returns: svexReturn(...)` si usas validación `returns` en Convex.
   - **Con archivos — forma manual (sin callback, retrocompatible):** `const res = await svexValid(ctx, schema, args, options?)` con `if (!res.ok) return res.error`, `return await res.fail(...)` y `await res.commit()`.
   - **`svexFail(...)` unificado (funciona igual con y sin archivos):**
     - `svexFail('Mensaje general')` → `$form`
     - `svexFail('campo', 'Mensaje')` → 1 campo
     - `svexFail({ campo1: 'Error 1', campo2: 'Error 2', $form: 'Opcional' })` → varios campos a la vez.
4. **En Svelte 5, NO mezcles `bind:value` con `{...f.field('campo')}`:**
   - `{...f.field('campo')}` adjunta automáticamente un Svelte 5 Attachment (`svelte/attachments`) que sincroniza DOM ↔ `f.data`, deduce el tipo nativo (`text`, `number`, `range`, `select`, `select multiple`, `checkbox`, `checkbox group`, `radio`, `textarea`, `file`, `file multiple`) y añade `aria-invalid="true"` cuando hay error.
   - Para radios usa el segundo parámetro: `{...f.field('rol', 'admin')}`.
   - Si necesitas leer o mutar valores por código, usa `f.data.campo`.
5. **Instalación y peer dependencies:**
   ```bash
   npm install svexvalid valibot
   # o con Zod v4:
   npm install svexvalid zod
   ```
   - `svelte >= 5.29.0` (requerido).
   - `convex >= 1.17.0` y `convex-svelte >= 0.10.0` (opcionales si solo usas `svexValid(schema)` en cliente sin Convex).

---

## 2. Árbol de decisión rápido

| Caso de uso                                              | Cliente (`svexvalid`)                                                                                                | Servidor (`svexvalid/convex`)                                                                                 |
| :------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| Validación local sin backend                             | `svexValid(schema)`                                                                                                  | Ninguno                                                                                                       |
| Endpoints SvelteKit `+server.ts` / API externa (`async`) | `svexValid(schema, async (data, ctx) => ...)`                                                                        | `svexSafeValid(schema, body)` en `+server.ts`                                                                 |
| Formulario o inputs sueltos **sin archivos**             | `svexValid(schema, api.mod.crear)`                                                                                   | `const data = await svexValid(schema, args)` + `svexFail(...)`                                                |
| Formulario / controles / solo archivos **con archivos**  | `svexValid(schema, api.mod.crear)` (+ `configureSvexValid({ upload, registerUpload })`)                              | `svexValid(ctx, schema, args, [options,] async (data) => ...)` + `svexFail(...)` + `returns: svexReturn(...)` |
| Edición de registro existente (con o sin archivos)       | `svexValid(schema, api.mod.editar, { initial: () => doc, extra: () => ({ id: doc._id }) })`                          | `svexValid(ctx, schema, args, { keepExisting: actual.fotosIds }, async (data) => ...)`                        |
| Edición inline en listas (`{#each}`)                     | Instancia 1 vez en `<script>` y usa `const f = form.for(item._id, { initial: () => item, extra: { id: item._id } })` | Misma mutation de edición                                                                                     |
| Botones de acción (eliminar, toggle, archivar)           | `const del = svexMutation(api.mod.eliminar)` y `del.for(item._id).run({ id: item._id })`                             | `await svexDeleteFiles(ctx, actual.fotosIds)` + `ctx.db.delete(...)`                                          |
| Subida manual fuera de formulario                        | `const up = svexUpload(api.svex_upload_guard.generarUrlSubida)`                                                      | `svexRegisterUpload` + `svexValid(ctx, ...)`                                                                  |

---

## 3. Recetas completas listas para copiar

### 3.1 Esquema compartido (Valibot v1 y Zod v4)

Colócalo en `convex/validators/productos.ts` (o `src/convex/validators/productos.ts` según tu `convex.json`):

```ts
// Opción A: Valibot v1+
import * as v from 'valibot';

export const productoSchema = v.object({
	nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
	precio: v.pipe(v.number('Ingresa un número válido'), v.minValue(0.01, 'Debe ser mayor a 0')),
	activo: v.optional(v.boolean(), true),
	imagenesIds: v.optional(
		v.pipe(
			v.array(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
					v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB por imagen')
				)
			),
			v.maxLength(5, 'Máximo 5 imágenes')
		)
	)
});
```

```ts
// Opción B: Zod v4+
import { z } from 'zod';

export const productoZodSchema = z.object({
	nombre: z.string().trim().min(3, 'Mínimo 3 caracteres'),
	precio: z.number('Ingresa un número válido').min(0.01, 'Debe ser mayor a 0'),
	imagenesIds: z
		.array(
			z
				.file('Archivo inválido')
				.mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP')
				.max(5 * 1024 * 1024, 'Máximo 5 MB por imagen')
		)
		.max(5, 'Máximo 5 imágenes')
		.optional()
});
```

> **Validación cruzada (ej. confirmar contraseña):** usa `v.forward(v.check(...), ['confirmar'])` en Valibot o `.refine(..., { path: ['confirmar'] })` en Zod. Si omites `path`, el error va al error global `f.errors.$form`.

---

### 3.2 Backend Convex SIN archivos (2 argumentos)

```ts
// convex/tareas.ts
import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexFail, svexMsg } from 'svexvalid/convex';
import { tareaSchema } from './validators/tareas';

export const crear = mutation({
	args: {
		titulo: v.string(),
		prioridad: v.union(v.literal('baja'), v.literal('media'), v.literal('alta'))
	},
	handler: async (ctx, args) => {
		// Sanea strings (\u0000, control chars, BiDi, NFC), valida y lanza ConvexError si falla
		const data = await svexValid(tareaSchema, args);

		const duplicada = await ctx.db
			.query('tareas')
			.withIndex('by_titulo', (q) => q.eq('titulo', data.titulo))
			.first();
		if (duplicada) {
			svexFail('titulo', 'Ya existe una tarea con ese título');
		}

		const id = await ctx.db.insert('tareas', data);
		return svexMsg('success', 'Tarea creada', { id });
	}
});
```

---

### 3.3 Configuración del Upload Guard en Convex (solo si subes archivos)

**1) `convex/schema.ts`** — monta la tabla `svex_upload_guard` en 1 línea:

```ts
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

export default defineSchema({
	...svexTables,
	productos: defineTable({
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage')))
	}).index('by_nombre', ['nombre'])
});
```

**2) `convex/svex_upload_guard.ts`** — URL firmada (privada con auth y opcionalmente pública por `purpose`), registro en servidor y purga de huérfanos:

```ts
import { ConvexError, v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
import {
	svexPurgeOrphanUploads,
	svexPurgeOrphansReturn,
	svexRegisterUpload,
	svexRegisterUploadArgs
} from 'svexvalid/convex';

// Ejemplo con acceso restringido (aquí exige sesión; adáptalo a tu regla: roles, cuotas, API keys, tokens, etc.)
export const generarUrlSubida = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('No autenticado');
		return await ctx.storage.generateUploadUrl();
	}
});

export const registrarSubida = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('No autenticado');
		// Lee ownerId automáticamente desde ctx.auth.getUserIdentity()?.subject,
		// mide size/sha256 desde _storage y sniffea magic bytes reales en servidor.
		await svexRegisterUpload(ctx, args);
		return null;
	}
});

// Público (opcional, ej. formularios abiertos sin login): fija `purpose` en servidor
export const generarUrlSubidaPublica = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => await ctx.storage.generateUploadUrl()
});

export const registrarSubidaPublica = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		await svexRegisterUpload(ctx, { ...args, purpose: 'publico' });
		return null;
	}
});

export const purgarHuerfanos = internalMutation({
	args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
	returns: svexPurgeOrphansReturn, // v.object({ purgedCount: v.number(), storageIds: v.array(v.string()) })
	handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});
```

> **Subidas públicas/anónimas autorizadas con token opaco (`uploadArgs` / `registerUploadArgs`):**
> Cuando un flujo público sin sesión (`ctx.auth === null`) debe autorizar la subida contra un registro previo (ej. `registrationId + accessToken`), propaga `...svexRegisterUploadArgs`, valida el token en tiempo constante (`timingSafeEqualHex` / comparación segura) y pásalos desde el cliente con `uploadArgs` y `registerUploadArgs`:
>
> ```ts
> // convex/svex_upload_guard.ts
> export const generarUrlComprobante = mutation({
> 	args: { registrationId: v.id('registrations'), accessToken: v.string() },
> 	returns: v.string(),
> 	handler: async (ctx, args) => {
> 		await validarTokenRegistro(ctx, args.registrationId, args.accessToken);
> 		return await ctx.storage.generateUploadUrl();
> 	}
> });
>
> export const registrarComprobante = mutation({
> 	args: {
> 		...svexRegisterUploadArgs,
> 		registrationId: v.id('registrations'),
> 		accessToken: v.string()
> 	},
> 	returns: v.null(),
> 	handler: async (ctx, args) => {
> 		await validarTokenRegistro(ctx, args.registrationId, args.accessToken);
> 		await svexRegisterUpload(ctx, {
> 			storageId: args.storageId,
> 			filename: args.filename,
> 			purpose: 'payment_receipt' // fijado siempre en servidor
> 		});
> 		return null;
> 	}
> });
> ```
>
> ```ts
> // En Svelte 5:
> const f = svexValid(receiptSchema, api.registrations.submitManualReceipt, {
> 	upload: api.svex_upload_guard.generarUrlComprobante,
> 	registerUpload: api.svex_upload_guard.registrarComprobante,
> 	uploadArgs: () => ({ registrationId, accessToken }),
> 	registerUploadArgs: () => ({ registrationId, accessToken }),
> 	extra: () => ({ registrationId, accessToken })
> });
> ```

**3) `convex/crons.ts` (opcional, recomendado para archivos abandonados antes de enviar):**

```ts
import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();
crons.interval(
	'purgar uploads huérfanos svexvalid',
	{ minutes: 30 },
	internal.svex_upload_guard.purgarHuerfanos,
	{ olderThanMs: 30 * 60 * 1000, batchSize: 50 }
);
export default crons;
```

**4) `convex/http.ts` (opcional, para servir archivos con cabeceras anti-XSS):**

```ts
import { httpRouter } from 'convex/server';
import type { GenericId } from 'convex/values';
import { httpAction } from './_generated/server';
import { detectMimeFromBytes, resolveSniffedMime, svexFileResponseHeaders } from 'svexvalid/convex';

const http = httpRouter();

http.route({
	path: '/archivo',
	method: 'GET',
	handler: httpAction(async (ctx, request) => {
		const url = new URL(request.url);
		const rawId = url.searchParams.get('storageId');
		if (!rawId) return new Response('Missing storageId', { status: 400 });

		let blob: Blob | null;
		try {
			blob = await ctx.storage.get(rawId as GenericId<'_storage'>);
		} catch {
			return new Response('Invalid storageId', { status: 400 });
		}
		if (!blob) return new Response('Not found', { status: 404 });

		const head = await blob.slice(0, 4096).arrayBuffer();
		const effectiveMime = resolveSniffedMime(blob.type, detectMimeFromBytes(new Uint8Array(head)));
		const filename = url.searchParams.get('name') ?? 'archivo';
		const inline = url.searchParams.get('inline') === '1';

		return new Response(blob, {
			status: 200,
			headers: svexFileResponseHeaders(effectiveMime, filename, { inline })
		});
	})
});

export default http;
```

---

### 3.4 Backend Convex CON archivos (Crear, Editar con `keepExisting` y Eliminar)

```ts
// convex/productos.ts
import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import {
	svexValid,
	svexFail,
	svexDeleteFiles,
	svexMsg,
	svexReturn,
	svexMessageReturn
} from 'svexvalid/convex';
import { productoSchema } from './validators/productos';

const idValidator = v.object({ id: v.id('productos') });

export const crear = mutation({
	args: {
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage')))
	},
	returns: svexReturn(idValidator),
	handler: async (ctx, args) =>
		svexValid(
			ctx,
			productoSchema,
			args,
			{
				maxTotalBytes: 15 * 1024 * 1024
				// guard: true, sniffMime: true, sanitizeStrings: true están ACTIVOS por defecto.
				// Para exigir registro obligatorio y propósito: guard: { requireRegistered: true, purpose: 'producto' }
			},
			async (data) => {
				const existe = await ctx.db
					.query('productos')
					.withIndex('by_nombre', (q) => q.eq('nombre', data.nombre))
					.first();
				if (existe) {
					// El mismo svexFail de siempre: limpia archivos nuevos sin throw y devuelve { __svex: 'validation', issues }
					svexFail('nombre', 'Ya existe un producto con ese nombre');
				}

				const id = await ctx.db.insert('productos', data);
				// commit() se ejecuta automáticamente al retornar
				return svexMsg('success', 'Producto registrado', { id });
			}
		)
});

export const editar = mutation({
	args: {
		id: v.id('productos'),
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage')))
	},
	returns: svexReturn(),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('productos', args.id);
		if (!actual) throw new ConvexError('Producto no encontrado');

		return await svexValid(
			ctx,
			productoSchema,
			args,
			{ keepExisting: actual.imagenesIds },
			async (data) => {
				await ctx.db.patch('productos', args.id, {
					nombre: data.nombre,
					precio: data.precio,
					imagenesIds: data.imagenesIds?.length ? data.imagenesIds : undefined
				});
				// Al terminar, borra automáticamente solo los archivos quitados de `keepExisting` y marca los nuevos como `claimed`
				return svexMsg('Producto actualizado');
			}
		);
	}
});

export const eliminar = mutation({
	args: { id: v.id('productos') },
	returns: svexMessageReturn(idValidator),
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('productos', args.id);
		if (!actual) throw new ConvexError('Producto no encontrado');

		await svexDeleteFiles(ctx, actual.imagenesIds);
		await ctx.db.delete('productos', args.id);
		return svexMsg('info', 'Producto eliminado', { id: args.id });
	}
});
```

> **Actualizaciones parciales (`patch`) con `v.optional(v.file())`:**
> Por defecto (`keepExistingMode: 'replace'`), si pasas `keepExisting: actual.comprobanteId` y `args` omite el campo (`undefined`), `commit()` interpreta que el archivo fue eliminado y lo borra de `_storage`.
> Si una mutación actualiza otros campos sin reenviar el archivo existente (p. ej. solo editar `referencia`), usa **`keepExistingMode: 'preserve-when-omitted'`**:
>
> ```ts
> await svexValid(
> 	ctx,
> 	receiptSchema,
> 	args,
> 	{ keepExisting: actual.comprobanteId, keepExistingMode: 'preserve-when-omitted' },
> 	async (data) => {
> 		await ctx.db.patch('registros', args.id, {
> 			referencia: data.referencia,
> 			...(data.comprobanteId ? { comprobanteId: data.comprobanteId } : {})
> 		});
> 		return svexMsg('Actualizado');
> 	}
> );
> ```
>
> _(Si el cliente envía explícitamente `[]` o `null` en el campo de archivo para vaciarlo, `commit()` sí borra los anteriores normalmente)._
>
> **Reutilizar defaults de servidor en todo el proyecto:** usa `createSvex`:
>
> ```ts
> export const svex = createSvex({
> 	guard: { requireRegistered: true },
> 	sniffMime: true,
> 	maxTotalBytes: 15 * 1024 * 1024
> });
> // Uso: await svex.valid(ctx, schema, args, { guard: { purpose: 'avatar' } })
> // (los objetos `guard` se fusionan sin perder `requireRegistered: true`)
> ```

---

### 3.5 Configuración global en cliente (`src/routes/+layout.svelte`)

100 % opcional; evita repetir `upload`, `registerUpload` y manejador de toasts en cada página:

```svelte
<script lang="ts">
	import { setupConvex } from 'convex-svelte';
	import { configureSvexValid } from 'svexvalid';
	// SvelteKit 3 (src/env.ts + defineEnvVars):
	import { PUBLIC_CONVEX_URL } from '$app/env/public';
	// SvelteKit 2: import { PUBLIC_CONVEX_URL } from '$env/static/public';
	// Vite puro: import.meta.env.VITE_CONVEX_URL
	import { api } from '../convex/_generated/api.js';

	let { children } = $props();

	setupConvex(PUBLIC_CONVEX_URL);

	configureSvexValid({
		validateOn: 'auto',
		debounce: 300,
		upload: api.svex_upload_guard.generarUrlSubida,
		registerUpload: api.svex_upload_guard.registrarSubida,
		sendUploadFilename: true,
		onMessage: (msg) => {
			// Conecta aquí sonner, svelte-french-toast, etc.
			console.log(msg.type, msg.text);
		}
	});
</script>

{@render children()}
```

---

### 3.6 Frontend Svelte 5 — Con `<form>`, sin `<form>`, archivos y edición

#### A) Formulario clásico (`<form {...f.form}>`)

```svelte
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { productoSchema } from '../../convex/validators/productos.js';

	const f = svexValid(productoSchema, api.productos.crear, {
		// uploadPurpose: 'producto', // si el servidor exige purpose
		maxTotalBytes: 15 * 1024 * 1024
	});
</script>

<form {...f.form}>
	<input {...f.field('nombre')} type="text" />
	{#if f.errors.nombre}<p>{f.errors.nombre}</p>{/if}

	<input {...f.field('precio')} type="number" step="0.01" />
	{#if f.errors.precio}<p>{f.errors.precio}</p>{/if}

	<!-- Radios: pasa el valor como 2.º argumento -->
	<!-- <input {...f.field('rol', 'admin')} type="radio" /> -->

	<!-- Campos anidados con notación de punto -->
	<!-- <input {...f.field('direccion.calle')} type="text" /> -->
	<!-- {#if f.errors.of('direccion.calle')}<p>{f.errors.of('direccion.calle')}</p>{/if} -->

	<input
		{...f.field('imagenesIds')}
		type="file"
		multiple
		accept="image/jpeg,image/png,image/webp"
	/>
	{#if f.errors.imagenesIds}<p>{f.errors.imagenesIds}</p>{/if}

	<!-- Previsualizaciones seguras (nunca crea blob: para SVG) y botón quitar -->
	{#each f.files('imagenesIds') as item (item.key)}
		<div>
			{#if item.previewUrl}<img src={item.previewUrl} alt={item.name} width="64" />{/if}
			<span>{item.name}</span>
			<button type="button" onclick={item.remove}>Quitar</button>
		</div>
	{/each}

	{#if f.uploading}
		<p>Subiendo: {f.progress().percent}% ({f.progress().loaded}/{f.progress().total} B)</p>
		<button type="button" onclick={f.abortUpload}>Cancelar subida</button>
	{/if}

	{#if f.errors.$form}<p>{f.errors.$form}</p>{/if}

	<button type="submit" disabled={f.pending}>
		{f.pending ? 'Guardando...' : 'Guardar'}
	</button>
</form>
```

#### B) Sin `<form>` (controles sueltos o solo subida de archivo)

```svelte
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { avatarSchema } from '../../convex/validators/perfiles.js';

	const f = svexValid(avatarSchema, api.perfiles.subirAvatar);
</script>

<!-- Sin <form>: funciona en cualquier <div> con onchange={() => f.submit()} o un botón onclick={() => f.submit()} -->
<input
	{...f.field('avatarId')}
	type="file"
	accept="image/png,image/webp"
	onchange={() => f.submit()}
/>
{#if f.errors.avatarId}<p>{f.errors.avatarId}</p>{/if}
```

#### C) Edición de registro existente + tiempo real de Convex

```svelte
<script lang="ts">
	import { useQuery } from 'convex-svelte';
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { productoSchema } from '../../convex/validators/productos.js';

	let { id } = $props();
	const prodQuery = useQuery(api.productos.obtener, () => ({ id }));

	const f = svexValid(productoSchema, api.productos.editar, {
		// Función reactiva: se hidrata al llegar datos y NO pisa si f.dirty === true
		initial: () =>
			prodQuery.data
				? {
						nombre: prodQuery.data.nombre,
						precio: prodQuery.data.precio,
						// Los archivos existentes se pasan como SvexExistingFile[]
						imagenesIds: prodQuery.data.imagenes.map((img) => ({
							storageId: img.storageId,
							url: img.url,
							name: img.name,
							size: img.size,
							type: img.type
						}))
					}
				: undefined,
		// TypeScript EXIGE `extra` si la mutation requiere argumentos fuera del schema (ej. `id`)
		extra: () => ({ id })
	});
</script>

{#if f.hasServerUpdate}
	<button type="button" onclick={f.syncServerData}>
		Hay cambios nuevos en el servidor — recargar
	</button>
{/if}
```

#### D) Listas con `.for(key)` y acciones con `svexMutation`

```svelte
<script lang="ts">
	import { svexMutation, svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { tareaSchema } from '../../convex/validators/tareas.js';

	let { tareas } = $props();

	// Instanciar UNA sola vez fuera del {#each}
	const editar = svexValid(tareaSchema, api.tareas.editar);
	const eliminar = svexMutation(api.tareas.eliminar);
</script>

{#each tareas as item (item._id)}
	{@const row = editar.for(item._id, {
		initial: () => ({ titulo: item.titulo, prioridad: item.prioridad }),
		extra: { id: item._id }
	})}
	{@const del = eliminar.for(item._id)}

	<form {...row.form}>
		<input {...row.field('titulo')} type="text" />
		<button type="submit" disabled={row.pending}>Guardar</button>
		<button type="button" disabled={del.pending} onclick={() => del.run({ id: item._id })}>
			Eliminar
		</button>
	</form>
{/each}
```

#### E) Validación en cliente, endpoints SvelteKit `+server.ts` (`async`) y UI sin `bind:value`

**1. Validación pura en cliente:**

```ts
const f = svexValid(contactoSchema, {
	validateOn: 'auto',
	onSuccess: (data, { reset }) => {
		console.log('Válido:', data);
		reset();
	}
});
```

**2. Handler `async` para endpoints SvelteKit `+server.ts` o APIs externas (`f.pending` + `svexSafeValid`):**
Cuando envías a un `+server.ts` que guarda secretos privados, pasa una función `async (data, ctx) => ...` como 2.º argumento. `f.pending` permanece en `true` hasta que termina la promesa, NO resetea si falla, y mapea automáticamente `{ ok: false, issues }` (de `svexSafeValid`) o `{ __svex: 'validation', issues }`:

```ts
// En tu +page.svelte o modal:
const f = svexValid(
	registroSchema,
	async (data, ctx) => {
		const res = await fetch('/api/registrations/qr', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(data)
		});
		const json = await res.json();
		if (!res.ok) {
			if (Array.isArray(json?.issues)) {
				// Mapea todos los issues, actualiza serverErrorFields y enfoca el primer control inválido
				ctx.setIssues(json.issues);
				return; // o return json; (también se auto-detecta { ok: false, issues })
			}
			ctx.fail(json?.message ?? 'Error al procesar el registro');
		}
		return json;
	},
	{ resetOnSuccess: false }
);

// También puedes mapear issues manualmente fuera del handler en cualquier momento:
// f.setIssues(json.issues, { focus: true });
```

> **Si usas `onSuccess: async (data, ctx) => ...` sin 2.º argumento:** en modo sin Convex `f.pending` también espera a la promesa, pero recuerda pasar `resetOnSuccess: false` (o usar `ctx.keep()`) si vas a permanecer en el modal o pasar al Paso 2.
> **Inputs flotantes tipo Material-3 / HeroUI v2 sin `bind:value`:** usa `data-filled={Boolean(f.data.nombre)}` junto con `{...f.field('nombre')}` y reglas CSS `:focus` / `:not(:placeholder-shown)`.

#### F) Validadores asíncronos por campo (`fieldValidators` con `AbortSignal`) e integridad SHA-256

```ts
import { computeFileSha256, svexValid } from 'svexvalid';

// 1. Validador async con cancelación automática al seguir escribiendo
const f = svexValid(perfilSchema, api.perfiles.crear, {
	debounceByField: { slug: 250 },
	fieldValidators: {
		slug: async (valor, { signal }) => {
			if (!valor) return null;
			const ok = await comprobarSlug(valor, signal);
			return ok ? null : 'Ese slug ya está ocupado';
		}
	}
});

// 2. Verificación opcional de integridad SHA-256 cliente -> servidor:
// Calcula `const sha256 = await computeFileSha256(file)` y pásalo a `expectedSha256: { [storageId]: sha256 }` en el servidor.
```

#### G) Formularios multipaso (wizards), `SvexFormError` y `SvexClientMessage`

Formas exactas de error y mensaje emitidas en `onError`, `onMessage` y `submit()`:

```ts
export type SvexFormError =
	| { type: 'validation'; source: 'client' | 'server'; issues: SvexIssue[]; message: string }
	| { type: 'server'; message: string; data: unknown; raw: unknown };

export type SvexClientMessage = {
	type: SvexMessageType; // por defecto: 'success' | 'info' | 'warning' | 'error'
	text: string;
	data?: unknown;
	meta?: SvexMessageMeta;
};
```

Patrón recomendado para **wizards multipaso** (validar solo el Paso 1 antes de avanzar y regresar automáticamente si un error final apunta a campos del Paso 1):

```ts
const STEP1_FIELDS = ['nombre', 'email', 'whatsapp'] as const;
let step = $state<1 | 2>(1);

const f = svexValid(
	registroSchema,
	async (data, ctx) => {
		/* ... */
	},
	{
		resetOnSuccess: false,
		onError: (err) => {
			if (
				err.type === 'validation' &&
				err.issues.some((i) => STEP1_FIELDS.some((p) => i.path === p || i.path.startsWith(`${p}.`)))
			) {
				step = 1;
			}
		}
	}
);

async function irAlPaso2() {
	const check = await f.validate([...STEP1_FIELDS]);
	if (check.ok) step = 2;
}
```

#### H) Extender mensajes con `SvexRegister` (Module Augmentation)

Por defecto, `SvexMessageType` es la unión estricta `'success' | 'info' | 'warning' | 'error'` (compatible con narrowing estricto en TypeScript 6 sin ensanchamiento a `string`). Si tu app necesita tipos o metadatos personalizados en toasts, decláralos en `src/app.d.ts`:

```ts
// En proyectos full-stack Convex + SvelteKit (se hereda automáticamente en 'svexvalid'):
declare module 'svexvalid/convex' {
	interface SvexRegister {
		messageType: 'success' | 'info' | 'warning' | 'error' | 'promo';
		messageMeta: { description?: string; duration?: number };
	}
}

// O solo en frontend ('svexvalid' sin Convex):
// declare module 'svexvalid' { interface SvexRegister { ... } }
```

---

## 4. Referencia completa de API y opciones

### 4.1 Modos de validación (`validateOn`)

| Modo                 | Comportamiento                                                                                                                                       |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'auto'` _(default)_ | Silencioso en la primera escritura; valida al `blur` (si el campo fue editado) y luego en vivo con debounce; limpia errores al instante al corregir. |
| `'live'`             | Valida en vivo desde la primera pulsación (con `debounce` en error nuevo y limpieza instantánea al corregir).                                        |
| `'blur'`             | Valida solo al salir del campo (`focusout`), limpia al instante al corregir.                                                                         |
| `'submit'`           | Ignora `input` y `blur`; valida únicamente al llamar `submit()` o `validate()`.                                                                      |
| `'eager'`            | Valida inmediatamente al montar y tras `reset()`, actualizando errores en 0 ms.                                                                      |

> - Los controles de archivo (`<input type="file">`) validan **siempre al instante** sin debounce.
> - Los controles discretos (`<select>`, `checkbox`, `radio`) validan al instante en `'auto'` y `'live'` sin esperar debounce.
> - `validateOn` acepta también un getter reactivo: `validateOn: () => modoActual`.

### 4.2 Propiedades y métodos del controlador `svexValid(...)` (Cliente)

| Miembro                                                                         | Descripción                                                                                                                                 |
| :------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `f.form`                                                                        | Handle para `<form {...f.form}>` (solo expone el símbolo attachment como enumerable; sin atributos basura en el DOM).                       |
| `f.field(name)` / `f.field(name, radioValue)`                                   | Props + attachment para `<input>`, `<select>`, `<textarea>` (con soporte de rutas `a.b`).                                                   |
| `f.data`                                                                        | Estado `$state` editable del formulario.                                                                                                    |
| `f.errors`                                                                      | Proxy reactivo: `f.errors.campo`, `f.errors.$form`, `f.errors.of('direccion.calle')`, `f.errors.all`.                                       |
| `f.pending`, `f.uploading`, `f.dirty`, `f.valid`, `f.submitted`                 | Estados reactivos booleanos.                                                                                                                |
| `f.dirtyFields`, `f.touchedFields`                                              | Mapas por campo.                                                                                                                            |
| `f.hasServerUpdate`, `f.syncServerData()`                                       | Detección y sincronización de cambios remotos en tiempo real sin pisar ediciones locales.                                                   |
| `f.message`, `f.result`, `f.serverError`                                        | Último mensaje `svexMsg`, resultado tipado de Convex y error de servidor.                                                                   |
| `f.files(campo)`, `f.preview(campo)`                                            | Lista `SvexFileItem[]` (`key`, `name`, `size`, `type`, `previewUrl`, `isNew`, `storageId`, `file`, `remove()`) y primera URL segura.        |
| `f.progress(campo?)`, `f.abortUpload()`                                         | Progreso `{ percent, loaded, total, remaining }` global o por campo y cancelación XHR.                                                      |
| `f.validate(campos?)`, `f.submit(overrideValues?)`                              | Validación total/parcial y envío completo (validar → subir archivos → `registerUpload` → `beforeSubmit` → mutation Convex o handler async). |
| `f.reset(valores?)`, `f.keep()`, `f.load(registro)`                             | Gestión del estado base (`baseline`) y limpieza de timers/ObjectURLs.                                                                       |
| `f.setError(campo, msg)`, `f.setIssues(issues, opts?)`, `f.clearErrors(campo?)` | Control manual de errores individuales o por lote desde `+server.ts` (`svexSafeValid`).                                                     |
| `f.for(key, overrides?)`, `f.destroy()`                                         | Instancias aisladas por fila en listas y limpieza manual fuera de componentes.                                                              |

### 4.3 Opciones clave de `svexValid(ctx, schema, args, options)` (Servidor)

| Opción                                                     | Default       | Descripción                                                                                                                                                                                                                                                                                      |
| :--------------------------------------------------------- | :------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `guard`                                                    | `true`        | Usa `svex_upload_guard` (resuelve `ownerId` de `ctx.auth`, verifica propiedad/integridad, reutiliza `detectedMime`, impide borrar archivos externos). Acepta `false` u objeto `{ ownerId, purpose, keepExisting, tableName, requireRegistered, allowDeleteUnregistered, maxUnregisteredAgeMs }`. |
| `keepExisting`                                             | `undefined`   | `Id<'_storage'>` o arreglo de IDs ya guardados al editar (no se borran al fallar; los eliminados se borran en `res.commit()`).                                                                                                                                                                   |
| `keepExistingMode`                                         | `'replace'`   | `'replace'` borra los `keepExisting` ausentes al hacer `commit()`; `'preserve-when-omitted'` conserva `keepExisting` si los campos de archivo no se enviaron ni vaciaron explícitamente (`[]` / `null`).                                                                                         |
| `sniffMime`                                                | `true`        | Inspecciona hasta 4.096 bytes reales (magic bytes + tokenizador HTML5 WHATWG §13.2.5) y bloquea MIME spoofing / SVG / HTML / XXE / polyglots ASCII.                                                                                                                                              |
| `maxSniffBytes`                                            | `8 MB`        | Límite por archivo para `ctx.storage.get()` (fail-closed a `application/octet-stream` para binarios verificables mayores al límite).                                                                                                                                                             |
| `sanitizeStrings`                                          | `true`        | Sanea recursivamente `\u0000`, control chars C0/C1, BiDi overrides y normaliza NFC (bloqueando `__proto__`/ciclos/DAG DoS).                                                                                                                                                                      |
| `cleanupOnFail`                                            | `true`        | Borra automáticamente de `_storage` solo los archivos nuevos autorizados si falla la validación.                                                                                                                                                                                                 |
| `maxTotalBytes`                                            | `undefined`   | Presupuesto total máximo en bytes de todos los archivos de la petición.                                                                                                                                                                                                                          |
| `expectedSha256`                                           | `undefined`   | Mapa `{ [storageId]: sha256HexOBase64 }` verificado en tiempo constante; fail-closed para todo archivo nuevo si se activa.                                                                                                                                                                       |
| `maxFiles` / `maxIssues`                                   | `100` / `200` | Límites anti-DoS.                                                                                                                                                                                                                                                                                |
| `files`                                                    | `undefined`   | Escape hatch (`['avatar', 'items.*.foto']`) para librerías Standard Schema distintas a Valibot/Zod.                                                                                                                                                                                              |
| `verifyFileOwnership` / `canDeleteFile` / `maxDeleteAgeMs` | `undefined`   | Hooks adicionales de autorización y ventana de borrado.                                                                                                                                                                                                                                          |

---

## 5. Garantías de seguridad integradas y checklist de producción

`svexvalid` protege automáticamente contra:

- **MIME spoofing, Stored XSS y XXE:** sniffer de 4 KB con tokenizador HTML5 WHATWG §13.2.5, detección de SVG/HTML/XML/XXE (incluyendo UTF-16LE/BE, BOM, bytes nulos, `--!>`, entidades HTML, `javascript:`/`data:*/*+xml`) y validación estructural binaria de PNG, JPEG, GIF, WebP (VP8/VP8L/VP8X), AVIF, MP4, PDF, ICO, BMP, TIFF, ZIP, GZIP, WebM y OGG.
- **IDOR, replay y borrado de archivos externos:** `svex_upload_guard` vincula cada upload a `ownerId`, `purpose`, `size` y `sha256`; impide reusar archivos `claimed`, impide secuestro retroactivo de `_storage` antiguos (`maxAgeMs`), y nunca borra archivos no registrados salvo opt-in explícito.
- **Prototype pollution, ReDoS y DoS por DAG/ciclos:** bloqueo de `__proto__`/`constructor`/`prototype` en cliente y servidor, presupuestos de profundidad/nodos y recorridos lineales $O(N)$.
- **Fugas de archivos huérfanos:** limpieza automática al fallar validación (incluyendo `z.array(z.file()).max(N)` en Zod v4, uniones anidadas e IDs malformados), `res.fail()`, `res.commit()`, `onUploadRollback` y `svexPurgeOrphanUploads`.
- **Cabeceras HTTP seguras:** `svexFileResponseHeaders` fuerza `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Disposition` RFC 5987 saneado y descarga obligatoria (`attachment` + `application/octet-stream`) para cualquier MIME web peligroso.

**Checklist obligatorio en tu app de producción:**

1. Configura autenticación real en Convex (`ctx.auth`) y **no aceptes `ownerId` desde `args` del cliente** en `registrarSubida` ni en mutations de escritura.
2. Verifica sesión dentro de `generarUrlSubida` antes de llamar `ctx.storage.generateUploadUrl()`.
3. Para máxima defensa en flujos sensibles (KYC, facturas, avatares), usa `guard: { requireRegistered: true, purpose: '...' }`.
4. Si sirves archivos al navegador, hazlo mediante `httpAction` con `detectMimeFromBytes` + `resolveSniffedMime` + `svexFileResponseHeaders`.

---

## 6. Errores comunes que la IA debe evitar

| ❌ Incorrecto                                                                        | ✅ Correcto                                                                                    |
| :----------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `import { svexValid } from 'svexvalid'` dentro de `convex/`                          | `import { svexValid } from 'svexvalid/convex'`                                                 |
| `throw new ConvexError(...)` tras `svexValid(ctx, ...)` en mutations con archivos    | `if (!res.ok) return res.error;` y `return await res.fail('campo', 'msg');`                    |
| Olvidar `await res.commit()` tras `ctx.db.insert` / `ctx.db.patch`                   | Llamar `await res.commit()` siempre después de guardar en BD                                   |
| Usar `returns: v.object({ id: v.id(...) })` en una mutation que devuelve `res.error` | Usar `returns: svexReturn(v.object({ id: v.id(...) }))`                                        |
| `<input {...f.field('nombre')} bind:value={f.data.nombre} />`                        | `<input {...f.field('nombre')} type="text" />` (el attachment ya sincroniza)                   |
| Llamar `svexValid(...)` dentro de un `{#each}`                                       | Crear una instancia en `<script>` y usar `ctrl.for(item._id, ...)` dentro del `{#each}`        |
| Usar `v.string()` en el esquema compartido para campos de archivo                    | Usar `v.file()` / `z.file()` en el esquema compartido y `v.id('_storage')` en `args` de Convex |
| Omitir `extra: () => ({ id })` en `svexValid(schema, api.mod.editar, ...)`           | Pasar `extra` con los argumentos que exige Convex fuera del esquema                            |
