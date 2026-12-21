# `svexvalid`

[![npm version](https://img.shields.io/npm/v/svexvalid?color=0ea5e9&label=npm)](https://www.npmjs.com/package/svexvalid)
[![license](https://img.shields.io/npm/l/svexvalid?color=10b981)](./LICENSE)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00)](https://svelte.dev)
[![Standard Schema v1](https://img.shields.io/badge/Standard%20Schema-v1-6366f1)](https://standardschema.dev)

🌐 **Idioma / Language:** [English](./README.md) · **Español**

Validación reactiva **cliente ↔ servidor** y subida segura de archivos **headless** para **Svelte 5 + SvelteKit + Convex**, compatible con **Valibot v1, Zod v4 y cualquier librería Standard Schema v1**.

Escribe tus reglas de validación **una sola vez** y usa **`svexValid()`** en ambos extremos: con `<form>`, con controles sueltos sin `<form>`, con 1 o varios archivos, en listas editables o en formularios 100 % cliente sin Convex.

---

## Instalación

```bash
# Con Valibot v1 (recomendado)
npm install svexvalid valibot

# O con Zod v4
npm install svexvalid zod
```

**Requisitos (peer dependencies):**

- `svelte >= 5.29.0`
- `convex >= 1.17.0` y `convex-svelte >= 0.10.0` _(opcionales si solo usas `svexValid(schema)` en cliente sin backend)_

---

## Mapa rápido: qué hace cada función y dónde se usa

### En el frontend — `import { ... } from 'svexvalid'`

| Función                               | Para qué sirve                                                                                                             |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------- |
| `svexValid(schema, mutation?, opts?)` | Crea el controlador reactivo del formulario (maneja valores, errores por campo, subida de archivos y envío a Convex).      |
| `configureSvexValid(config)`          | Configuración global opcional (se llama una vez en `+layout.svelte` para no repetir `upload`, `registerUpload` ni toasts). |
| `svexMutation(mutation, opts?)`       | Para botones de acción fuera de formularios (eliminar, cambiar estado, dar like) con bloqueo de doble clic y `.for(id)`.   |
| `svexUpload(source, opts?)`           | Para subir archivos manualmente fuera de un formulario con progreso real (`%` y bytes) y cancelación.                      |
| `computeFileSha256(file)`             | _(Opcional)_ Calcula la huella digital SHA-256 de un archivo en el navegador para verificar en servidor que llegó intacto. |

### En el backend — `import { ... } from 'svexvalid/convex'` _(0 KB de Svelte, 0 APIs del navegador)_

| Función                                         | Para qué sirve                                                                                                                                                                                                     |
| :---------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svexValid(schema, args)`                       | **Sin archivos:** limpia textos, valida el esquema y lanza `ConvexError` con los errores por campo si algo falla.                                                                                                  |
| `svexValid(ctx, schema, args, [opts,] fn)`      | **Con archivos:** valida campos + archivos reales, borra inválidos si falla, intercepta `svexFail(...)` y hace `commit()` automáticamente al terminar `fn(data)`.                                                  |
| `svexFail(...)`                                 | **Una sola función para todos los errores personalizados:** `svexFail('Error general')`, `svexFail('campo', 'Mensaje')` o `svexFail({ email: 'En uso', slug: 'Ocupado' })`. Funciona igual **con y sin archivos**. |
| `svexMsg(tipo, texto, data?)`                   | Devuelve un mensaje estructurado (`success`, `info`, `warning`, `error`) que el cliente recibe en `f.message` y `onMessage`.                                                                                       |
| `svexReturn(dataValidator?)`                    | _(Opcional, solo si usas `returns:` en Convex)_ Atajo de 1 línea para tipar mutations con archivos que devuelven tanto errores de validación como `svexMsg(...)`.                                                  |
| `svexTables`                                    | Agrega la tabla `svex_upload_guard` en 1 línea dentro de `convex/schema.ts` para llevar el control de archivos subidos.                                                                                            |
| `svexRegisterUpload` / `svexRegisterUploadArgs` | Registra un archivo recién subido en `svex_upload_guard`, asociándolo al usuario actual y verificando su tipo real.                                                                                                |
| `svexDeleteFiles(ctx, ids)`                     | Elimina 1 o varios archivos de `_storage` **y** borra también su registro en `svex_upload_guard`.                                                                                                                  |
| `svexPurgeOrphanUploads(ctx, opts?)`            | Para usar en un cron: limpia archivos abandonados antes de enviar el formulario, sin tocar nunca archivos ajenos a `svexvalid`.                                                                                    |
| `svexPurgeOrphansReturn`                        | Validador `returns:` de Convex para `svexPurgeOrphanUploads` (`{ purgedCount: number, storageIds: string[] }`).                                                                                                    |
| `svexFileResponseHeaders(...)`                  | Genera cabeceras HTTP seguras al servir/descargar archivos desde un `httpAction`.                                                                                                                                  |
| `createSvex(defaults)`                          | Crea tu propia instancia preconfigurada de servidor para no repetir opciones en cada mutation.                                                                                                                     |
| `svexSafeValid(schema, input)`                  | Igual que `svexValid(schema, input)`, pero devuelve `{ ok, data }` o `{ ok: false, issues }` sin lanzar excepción.                                                                                                 |

---

## Nivel 1 — Validación básica sin archivos

### 1. Define tu esquema una sola vez (`convex/validators/tareas.ts`)

```ts
import * as v from 'valibot';
// Con Zod v4 funciona exactamente igual:
// import { z } from 'zod';

export const tareaSchema = v.object({
	titulo: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
	horas: v.pipe(v.number('Ingresa un número válido'), v.minValue(1, 'Mínimo 1 hora')),
	prioridad: v.picklist(['baja', 'media', 'alta'], 'Elige una prioridad válida')
});
```

### 2. Valida en tu mutation de Convex (`convex/tareas.ts`)

```ts
import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexFail, svexMsg } from 'svexvalid/convex';
import { tareaSchema } from './validators/tareas';

export const crear = mutation({
	args: {
		titulo: v.string(),
		horas: v.number(),
		prioridad: v.union(v.literal('baja'), v.literal('media'), v.literal('alta'))
	},
	handler: async (ctx, args) => {
		// 1) Valida contra el esquema compartido.
		// Si falla, lanza un ConvexError estructurado con { campo -> mensaje de Valibot/Zod }
		// y Convex revierte automáticamente cualquier cambio en la BD.
		const data = await svexValid(tareaSchema, args);

		// 2) Regla de negocio: una sola función svexFail sirve para 1 campo, varios campos o error general
		const existe = await ctx.db
			.query('tareas')
			.withIndex('by_titulo', (q) => q.eq('titulo', data.titulo))
			.first();
		if (existe) {
			svexFail('titulo', 'Ya existe una tarea con ese título');
		}
		// También puedes usar:
		// svexFail('No tienes permisos para crear tareas');            -> error general (f.errors.$form)
		// svexFail({ titulo: 'Duplicado', horas: 'Excede tu cuota' }); -> varios inputs a la vez

		const id = await ctx.db.insert('tareas', data);
		return svexMsg('success', 'Tarea creada', { id });
	}
});
```

> **¿Cómo se muestran los errores del servidor en el cliente?**
> Cuando `svexValid(tareaSchema, args)` o `svexFail('titulo', '...')` lanzan `ConvexError`, el controlador del cliente lo atrapa automáticamente y asigna cada mensaje a su campo correspondiente (`f.errors.titulo`, `f.errors.horas`, `f.errors.prioridad`), marca `aria-invalid="true"` y enfoca el primer campo con error.
> Por ejemplo, si `horas` llega como `0` al servidor, el usuario verá el mensaje exacto de Valibot/Zod (`"Mínimo 1 hora"`) debajo del input `horas`.
>
> **¿Cómo conviven `args:` de Convex y `svexValid`?**
> En Convex, `args:` siempre se ejecuta **antes** del `handler` como cortafuegos de tipos base (`v.string()`, `v.number()`, `v.id('_storage')`) y para generar los tipos de `api.*`.
>
> - En uso normal con `svexvalid`, el mismo esquema valida los tipos **primero en el navegador**, así que los mensajes de Valibot/Zod se muestran al instante debajo de cada input antes de llamar a Convex.
> - Todas las reglas de contenido y negocio (longitud, email, rangos, archivos, magic bytes y `svexFail(...)`) pasan `args:`, corren en el `handler` y pintan su error en el input exacto.
> - Si alguien manipula la petición fuera de tu UI y envía texto donde `args:` espera `v.number()`, Convex lo bloquea antes del `handler` (en producción responde `"Server Error"`, que aparece en `f.serverError` y no marca un input puntual). Si un endpoint necesita aceptar tipos flexibles incluso sin pasar por tu cliente, decláralo como `v.union(v.number(), v.string())` en `args:` y valida el detalle en el esquema compartido.

### 3. Conecta tu vista Svelte 5 (`src/routes/tareas/+page.svelte`)

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { tareaSchema } from '../../convex/validators/tareas.js';

	const f = svexValid(tareaSchema, api.tareas.crear);
</script>

<form {...f.form}>
	<input {...f.field('titulo')} type="text" placeholder="Título" />
	{#if f.errors.titulo}<p>{f.errors.titulo}</p>{/if}

	<input {...f.field('horas')} type="number" />
	{#if f.errors.horas}<p>{f.errors.horas}</p>{/if}

	<select {...f.field('prioridad')}>
		<option value="baja">Baja</option>
		<option value="media">Media</option>
		<option value="alta">Alta</option>
	</select>
	{#if f.errors.prioridad}<p>{f.errors.prioridad}</p>{/if}

	<button type="submit" disabled={f.pending}>
		{f.pending ? 'Guardando...' : 'Crear tarea'}
	</button>
</form>
```

> **¿Por qué no necesitas `bind:value`?**
> Solo escribe tus controles HTML normales con su atributo `type` habitual (`type="text"`, `type="number"`, `type="checkbox"`, `type="file"`, etc.) y agrega `{...f.field('campo')}`. `svexvalid` detecta el tipo desde el propio input, sincroniza `f.data` automáticamente y coloca `aria-invalid="true"` cuando hay error.
> Para radios, pasa el valor como segundo argumento: `<input {...f.field('rol', 'admin')} type="radio" />`.

---

## Nivel 2 — Sin `<form>`, solo cliente o endpoints SvelteKit `+server.ts`

Si no quieres usar `<form>` (controles sueltos en un modal, flujo 100 % local o envío hacia un endpoint SvelteKit `POST /api/...` validado con `svexSafeValid`):

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { contactoSchema } from '$lib/validators/contacto';

	// Handler async como 2.º argumento: mantiene f.pending === true, mapea { issues } de svexSafeValid y evita reset si falla
	const f = svexValid(contactoSchema, async (datos, ctx) => {
		const res = await fetch('/api/contacto', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(datos)
		});
		const json = await res.json();
		if (!res.ok) {
			if (Array.isArray(json?.issues)) {
				ctx.setIssues(json.issues); // o simplemente `return json;`
				return;
			}
			ctx.fail(json?.message ?? 'No se pudo enviar el formulario');
		}
		return json;
	});
</script>

<div>
	<input {...f.field('email')} type="email" />
	{#if f.errors.email}<p>{f.errors.email}</p>{/if}
	<button type="button" disabled={f.pending} onclick={() => f.submit()}>Enviar</button>
</div>
```

---

## Nivel 3 — Subida segura de archivos (0 archivos huérfanos)

Cuando trabajas con archivos en Convex, el navegador sube primero el archivo a `_storage` y luego llama a tu mutation con el `storageId`. Para evitar archivos abandonados o accesos indebidos, `svexvalid` usa una pequeña tabla llamada **`svex_upload_guard`**:

1. **Propiedad por usuario y tipo de uso (`purpose`):** anota quién subió cada archivo y para qué entidad (ej. `'avatar'` o `'producto'`), impidiendo que un usuario adjunte o borre archivos subidos por otra persona, o que reutilice un archivo que ya pertenece a otro registro.
2. **Verificación real del archivo:** al registrarlo, el servidor inspecciona el contenido real del archivo (no solo el nombre `.png`) y guarda el resultado para no leerlo de nuevo.
3. **Limpieza 100 % segura:** si falla una validación o el usuario abandona el formulario, `svexvalid` borra **únicamente** los archivos que pasaron por `svex_upload_guard`, sin tocar jamás otros archivos que tu app suba por fuera.

### Paso 1 — Agrega `...svexTables` en `convex/schema.ts`

```ts
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

export default defineSchema({
	...svexTables, // crea automáticamente la tabla "svex_upload_guard"
	perfiles: defineTable({
		nombre: v.string(),
		avatarId: v.optional(v.id('_storage')) // ejemplo con 1 solo archivo
	}),
	productos: defineTable({
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage'))) // ejemplo con varios archivos
	}).index('by_nombre', ['nombre']),
	reclamos: defineTable({
		mensaje: v.string(),
		adjuntoId: v.optional(v.id('_storage')) // ejemplo de subida pública (sin login)
	})
});
```

### Paso 2 — Endpoints de subida: cómo proteger subidas privadas vs públicas (`convex/svex_upload_guard.ts`)

> **Control de acceso en tus manos:** `svexvalid` te da `svexRegisterUpload` para registrar y verificar los archivos, pero **las reglas de quién puede subir las defines tú dentro de cada `handler`**. Según lo que necesite tu app, ahí puedes validar una sesión iniciada, un rol o permiso, una cuota por cuenta, una API key, un token temporal, o dejar el endpoint abierto para formularios públicos (por ejemplo, acompañado de rate limit o captcha).

```ts
import { ConvexError, v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
import {
	svexPurgeOrphanUploads,
	svexPurgeOrphansReturn,
	svexRegisterUpload,
	svexRegisterUploadArgs
} from 'svexvalid/convex';

// ✅ EJEMPLO CON ACCESO RESTRINGIDO (aquí exige sesión; adáptalo a tu regla: roles, cuotas, tokens, etc.)
export const generarUrlSubida = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('Debes iniciar sesión para subir archivos');
		return await ctx.storage.generateUploadUrl();
	}
});

export const registrarSubida = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('Debes iniciar sesión para registrar archivos');
		// Guarda automáticamente ownerId = user.subject, tamaño real, SHA-256 y tipo MIME real
		await svexRegisterUpload(ctx, args);
		return null;
	}
});

// 🌐 CASO PÚBLICO (opcional): para formularios abiertos sin login (ej. soporte o reclamos)
// Aquí puedes agregar un límite de tasa (rate limit) o validación de captcha antes de dar la URL.
export const generarUrlSubidaPublica = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		return await ctx.storage.generateUploadUrl();
	}
});

export const registrarSubidaPublica = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		// Fija el propósito en servidor para que estos archivos públicos solo se acepten en "reclamos"
		await svexRegisterUpload(ctx, { ...args, purpose: 'reclamo_publico' });
		return null;
	}
});

// 🧹 Cron opcional: borra archivos que el usuario subió pero nunca llegó a enviar en el formulario
export const purgarHuerfanos = internalMutation({
	args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
	returns: svexPurgeOrphansReturn,
	handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});
```

> **Subidas públicas autorizadas con token opaco (`uploadArgs` / `registerUploadArgs`):** si un flujo sin sesión verifica un token temporal, pasa `uploadArgs: () => ({ id, token })` y `registerUploadArgs: () => ({ id, token })` en cliente y propaga `...svexRegisterUploadArgs` en el `args:` de tu mutation `registerUpload`.

### Paso 3 — Configura valores globales una sola vez (`src/routes/+layout.svelte`)

```html
<script lang="ts">
	import { setupConvex } from 'convex-svelte';
	import { configureSvexValid } from 'svexvalid';
	// SvelteKit 3: import { PUBLIC_CONVEX_URL } from '$app/env/public';
	// SvelteKit 2: import { PUBLIC_CONVEX_URL } from '$env/static/public';
	import { PUBLIC_CONVEX_URL } from '$app/env/public';
	import { api } from '../convex/_generated/api.js';

	let { children } = $props();

	setupConvex(PUBLIC_CONVEX_URL);

	configureSvexValid({
		// Mutation por defecto para pedir la URL temporal de subida a Convex
		upload: api.svex_upload_guard.generarUrlSubida,

		// Mutation que registra el archivo en `svex_upload_guard` apenas termina de subir
		registerUpload: api.svex_upload_guard.registrarSubida,

		// (Opcional) Si es true, envía también el nombre original del archivo (ej. "contrato.pdf")
		// para guardarlo saneado en `svex_upload_guard` por si luego quieres descargarlo con su nombre
		sendUploadFilename: true,

		// (Opcional) Recibe todos los mensajes devueltos por `svexMsg(...)` en cualquier formulario.
		// Conéctalo aquí una sola vez a tu librería de toasts (svelte-sonner, etc.)
		onMessage: (msg) => console.log(msg.type, msg.text)

		// Otras opciones globales disponibles:
		// validateOn: 'auto' | 'live' | 'blur' | 'submit' | 'eager'
		// debounce: 300, uploadConcurrency: 4, uploadTimeoutMs: 30000, autoFocusOnError: true
	});
</script>

{@render children()}
```

> **¿Cómo conviven formularios privados y públicos en la misma app?**
> La configuración global usa las mutations privadas por defecto; en el formulario público puntual simplemente sobrescribes `upload` y `registerUpload`:
>
> ```ts
> const fReclamo = svexValid(reclamoSchema, api.reclamos.crearPublico, {
> 	upload: api.svex_upload_guard.generarUrlSubidaPublica,
> 	registerUpload: api.svex_upload_guard.registrarSubidaPublica
> });
> ```

### Paso 4 — Valida y guarda archivos automáticamente con `svexValid(ctx, schema, args, async (data) => ...)`

Solo envuelve tu lógica en el callback de `svexValid(...)` y **todo el ciclo de archivos se gestiona solo**:

- Si falla la validación, **tu bloque ni siquiera se ejecuta**, los archivos inválidos se borran automáticamente y el cliente muestra cada mensaje de Valibot/Zod debajo de su input exacto.
- Si rechazas por regla de negocio (1 campo, varios campos o error general), llama al **mismo `svexFail(...)` de siempre** _antes_ de escribir en la BD (`ctx.db.insert` / `ctx.db.patch`): `svexvalid` lo intercepta, borra los archivos recién subidos sin cancelar el borrado en Convex y envía los errores al cliente.
- Al terminar tu bloque sin errores, `svexvalid` confirma los archivos nuevos (`claimed`) y, si estás editando, borra automáticamente los archivos viejos que quitaste.

> **¿Para qué sirve `returns: svexReturn(...)`?**
> En Convex declarar `returns:` en una mutation es opcional (valida lo que devuelve tu función). Como una mutation con archivos devuelve **dos formas distintas** — `{ __svex: 'validation', issues }` cuando falla, o `{ __svex: 'message', type, text, data }` cuando sale bien — escribir ese `v.union(...)` a mano serían ~12 líneas repetitivas en cada archivo. `svexReturn(v.object({ id: v.id('productos') }))` genera exactamente ese `v.union(...)` en 1 sola línea. _(Si no declaras `returns:` en tus mutations de Convex, puedes omitirlo)._

#### Ejemplo A — Registro con 1 solo archivo (privado, ej. avatar de perfil)

```ts
// convex/validators/perfiles.ts
import * as v from 'valibot';

export const perfilSchema = v.object({
	nombre: v.pipe(v.string(), v.trim(), v.minLength(2, 'Mínimo 2 caracteres')),
	avatarId: v.optional(
		v.pipe(
			v.file('Archivo inválido'),
			v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
			v.maxSize(2 * 1024 * 1024, 'Máximo 2 MB')
		)
	)
});
```

```ts
// convex/perfiles.ts
import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { svexValid, svexMsg, svexReturn } from 'svexvalid/convex';
import { perfilSchema } from './validators/perfiles';

export const crear = mutation({
	args: {
		nombre: v.string(),
		avatarId: v.optional(v.id('_storage'))
	},
	returns: svexReturn(v.object({ id: v.id('perfiles') })),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('No autenticado');

		return await svexValid(
			ctx,
			perfilSchema,
			args,
			// Exige que el archivo haya pasado por registrarSubida y pertenezca a este usuario
			{ guard: { requireRegistered: true, purpose: 'avatar' } },
			async (data) => {
				const id = await ctx.db.insert('perfiles', data);
				return svexMsg('success', 'Perfil guardado', { id });
			}
		);
	}
});
```

#### Ejemplo B — Registro con varios archivos (ej. galería de producto)

```ts
// convex/validators/productos.ts
import * as v from 'valibot';

export const productoSchema = v.object({
	nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
	precio: v.pipe(v.number('Ingresa un precio válido'), v.minValue(0.01, 'Debe ser mayor a 0')),
	imagenesIds: v.optional(
		v.pipe(
			v.array(
				v.pipe(
					v.file('Archivo inválido'),
					v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
					v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB por imagen') // límite INDIVIDUAL
				)
			),
			v.maxLength(5, 'Máximo 5 imágenes')
		)
	)
});
```

```ts
// convex/productos.ts
import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { svexValid, svexFail, svexMsg, svexReturn } from 'svexvalid/convex';
import { productoSchema } from './validators/productos';

export const crear = mutation({
	args: {
		nombre: v.string(),
		precio: v.number(),
		imagenesIds: v.optional(v.array(v.id('_storage')))
	},
	returns: svexReturn(v.object({ id: v.id('productos') })),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('No autenticado');

		return await svexValid(
			ctx,
			productoSchema,
			args,
			// Opcional: si cada foto permite hasta 5 MB (5×5 = 25 MB), esto limita la SUMA total a 15 MB
			{ maxTotalBytes: 15 * 1024 * 1024 },
			async (data) => {
				const existe = await ctx.db
					.query('productos')
					.withIndex('by_nombre', (q) => q.eq('nombre', data.nombre))
					.first();
				// El mismo svexFail de siempre: limpia automáticamente los archivos recién subidos
				if (existe) svexFail('nombre', 'Ya existe un producto con ese nombre');

				const id = await ctx.db.insert('productos', data);
				return svexMsg('success', 'Producto registrado', { id });
			}
		);
	}
});
```

#### Ejemplo C — Subida abierta/pública sin login (ej. formulario de reclamos)

```ts
// convex/reclamos.ts
import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexMsg, svexReturn } from 'svexvalid/convex';
import { reclamoSchema } from './validators/reclamos';

export const crearPublico = mutation({
	args: { mensaje: v.string(), adjuntoId: v.optional(v.id('_storage')) },
	returns: svexReturn(v.object({ id: v.id('reclamos') })),
	handler: async (ctx, args) =>
		svexValid(
			ctx,
			reclamoSchema,
			args,
			// Solo acepta archivos que entraron por registrarSubidaPublica (purpose: 'reclamo_publico')
			{ guard: { requireRegistered: true, purpose: 'reclamo_publico' } },
			async (data) => {
				const id = await ctx.db.insert('reclamos', data);
				return svexMsg('success', 'Reclamo enviado', { id });
			}
		)
});
```

### Paso 5 — Vista Svelte 5 con previsualización, progreso y cancelación

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { productoSchema } from '../../convex/validators/productos.js';

	const f = svexValid(productoSchema, api.productos.crear, {
		// Opcional (solo útil con múltiples archivos): impide iniciar la subida si la suma supera 15 MB
		maxTotalBytes: 15 * 1024 * 1024
	});
</script>

<form {...f.form}>
	<input {...f.field('nombre')} type="text" />
	{#if f.errors.nombre}<p>{f.errors.nombre}</p>{/if}

	<input {...f.field('precio')} type="number" step="0.01" />
	{#if f.errors.precio}<p>{f.errors.precio}</p>{/if}

	<input
		{...f.field('imagenesIds')}
		type="file"
		multiple
		accept="image/jpeg,image/png,image/webp"
	/>
	{#if f.errors.imagenesIds}<p>{f.errors.imagenesIds}</p>{/if}

	{#each f.files('imagenesIds') as item (item.key)}
		<div>
			{#if item.previewUrl}<img src={item.previewUrl} alt={item.name} width="64" />{/if}
			<span>{item.name}</span>
			<button type="button" onclick={item.remove}>Quitar</button>
		</div>
	{/each}

	{#if f.uploading}
		<p>Subiendo {f.progress().percent}% ({f.progress().loaded}/{f.progress().total} B)</p>
		<button type="button" onclick={f.abortUpload}>Cancelar</button>
	{/if}

	{#if f.errors.$form}<p>{f.errors.$form}</p>{/if}

	<button type="submit" disabled={f.pending}>Guardar</button>
</form>
```

> **¿Por qué existe `maxTotalBytes` si el schema ya tiene `maxSize`?**
> `maxSize(5 MB)` valida **cada archivo individual**. Si permites 5 archivos, podrían sumar 25 MB. `maxTotalBytes` valida la **suma de todos los archivos del formulario juntos** (en cliente antes de subir nada y también en servidor). Si tu formulario solo sube 1 archivo, no necesitas ponerlo.

---

## Cómo eliminar archivos correctamente (`svexDeleteFiles` y edición parcial)

Cuando borras un archivo de Convex, además de borrarlo de `_storage` conviene borrar su registro en `svex_upload_guard`. Para eso existe **`svexDeleteFiles(ctx, ids)`**, que acepta tanto **1 solo ID** (`actual.avatarId`) como **un array de varios IDs** (`actual.imagenesIds`):

```ts
// 1) Eliminar el registro completo junto con TODOS sus archivos (funciona con 1 o con varios)
export const eliminar = mutation({
	args: { id: v.id('productos') },
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('productos', args.id);
		if (actual) {
			await svexDeleteFiles(ctx, actual.imagenesIds); // borra de _storage + svex_upload_guard
			await ctx.db.delete('productos', args.id);
		}
		return svexMsg('info', 'Producto eliminado');
	}
});

// 2) Eliminar solo 1 archivo puntual de los 5 que tiene un registro (botón "Eliminar esta foto")
export const eliminarUnaFoto = mutation({
	args: { productoId: v.id('productos'), fotoId: v.id('_storage') },
	handler: async (ctx, args) => {
		const actual = await ctx.db.get('productos', args.productoId);
		if (!actual) return;

		await svexDeleteFiles(ctx, args.fotoId); // borra únicamente esa foto
		const restantes = (actual.imagenesIds ?? []).filter((id) => id !== args.fotoId);
		await ctx.db.patch('productos', args.productoId, { imagenesIds: restantes });
	}
});
```

> **Y si el usuario quita 1 o 2 de 3–5 fotos desde el formulario de edición:** no tienes que calcular nada a mano. Pasa `{ keepExisting: actual.imagenesIds }` en `svexValid(ctx, schema, args, { keepExisting }, async (data) => ...)` — al terminar tu bloque, `svexvalid` calcula la diferencia y borra automáticamente **solo las fotos quitadas**, conservando las demás (y si el usuario quitó todas, las borra todas).

---

## Nivel 4 — Casos avanzados del día a día

### 1. Editar un registro que tenía 3 archivos y el usuario elimina 1

Así funciona el flujo completo cuando un producto tenía `[foto1, foto2, foto3]` y al editar el usuario quita `foto2` (quedando `[foto1, foto3]`):

1. **En el navegador:** al hacer clic en "Quitar" sobre `foto2`, `f.data.imagenesIds` pasa a `[foto1, foto3]`. Al guardar, `svexvalid` valida que las 2 fotos restantes sigan cumpliendo el esquema (por ejemplo `minLength` / `maxLength`) y envía `['foto1', 'foto3']` **sin volver a subir nada**.
2. **En Convex:** `svexValid` recibe `{ keepExisting: actual.imagenesIds }` (`[foto1, foto2, foto3]`), valida los datos y ejecuta tu `ctx.db.patch(...)`.
3. **Limpieza automática:** al terminar el callback sin errores, `svexvalid` compara `keepExisting` contra lo guardado y **borra automáticamente solo `foto2`** de `_storage` y `svex_upload_guard`, dejando intactas `foto1` y `foto3`. Si algo fallara antes (por ejemplo `svexFail(...)` o una foto nueva inválida), **jamás borra ninguna de las 3 fotos anteriores**.

```ts
// Servidor: convex/productos.ts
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
				return svexMsg('success', 'Producto actualizado');
			}
		);
	}
});
```

> **En cliente con tiempo real:** pasa `initial: () => prodQuery.data` y `extra: () => ({ id })`. Si otro usuario edita el mismo registro mientras estás escribiendo, `svexvalid` **no sobrescribe tu borrador** y activa `f.hasServerUpdate` junto con `f.syncServerData()`.
> **Actualizaciones parciales con archivo opcional:** usa `keepExistingMode: 'preserve-when-omitted'` para que editar solo otros campos sin reenviar el archivo conserve `keepExisting` intacto.

### 2. Formularios multipaso (wizards) y `SvexFormError`

Valida cada paso con `await f.validate([...camposPaso1])` e inspecciona `err.type === 'validation'` en `onError` para regresar al paso correcto si el servidor rechaza un campo previo:

```ts
onError: (err) => {
	if (err.type === 'validation' && err.issues.some((i) => i.path === 'email')) {
		paso = 1;
	}
};
```

### 3. Formularios dentro de una lista (`{#each}`) con `.for(key)` y botones con `svexMutation`

Si tienes una tabla con 20 filas y quieres editar cada fila o tener un botón "Eliminar" independiente por fila (para que el estado `pending` y los errores de la fila 1 no afecten a la fila 2):

```html
<script lang="ts">
	import { svexMutation, svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { tareaSchema } from '../../convex/validators/tareas.js';

	let { tareas } = $props();

	// Se crean UNA sola vez fuera del {#each}
	const editar = svexValid(tareaSchema, api.tareas.editar);
	const eliminar = svexMutation(api.tareas.eliminar);
</script>

{#each tareas as item (item._id)}
	{@const fila = editar.for(item._id, {
		initial: () => ({ titulo: item.titulo, horas: item.horas, prioridad: item.prioridad }),
		extra: { id: item._id }
	})}
	{@const del = eliminar.for(item._id)}

	<form {...fila.form}>
		<input {...fila.field('titulo')} type="text" />
		<button type="submit" disabled={fila.pending}>Guardar</button>
		<button type="button" disabled={del.pending} onclick={() => del.run({ id: item._id })}>
			Eliminar
		</button>
	</form>
{/each}
```

### 4. Validación asíncrona por campo (`fieldValidators`, ej. comprobar si un usuario/slug ya existe)

```ts
const f = svexValid(perfilSchema, api.perfiles.crear, {
	debounceByField: { slug: 250 },
	fieldValidators: {
		// Si el usuario sigue escribiendo, svexvalid cancela automáticamente la consulta anterior con `signal`
		slug: async (valor, { signal }) => {
			if (!valor) return null;
			const libre = await verificarSlug(valor, signal);
			return libre ? null : 'Ese nombre de usuario ya está ocupado';
		}
	}
});
```

---

## Modos de validación (`validateOn`)

| Modo                 | Cuándo valida                                                                                                                                                                |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'auto'` _(default)_ | Silencioso mientras escribes por primera vez; valida al salir del campo (`blur`) si lo editaste, y a partir de ahí valida en vivo limpiando errores al instante al corregir. |
| `'live'`             | Valida en vivo desde la primera pulsación (con `debounce` para errores nuevos y limpieza instantánea al corregir).                                                           |
| `'blur'`             | Valida únicamente al salir del campo, limpiando al instante al corregir.                                                                                                     |
| `'submit'`           | No molesta mientras escribes; valida solo al presionar enviar o llamar `f.validate()`.                                                                                       |
| `'eager'`            | Valida de inmediato al abrir el formulario y tras `f.reset()`.                                                                                                               |

> También puedes cambiar el modo en caliente con un getter: `validateOn: () => modoActual`. Los campos `<input type="file">` validan siempre al instante.

---

## Seguridad integrada (explicada en simple)

1. **Puedes permitir cualquier formato que necesites (PDF, Excel `.xlsx`, Word, JSON, CSV, ZIP, imágenes, etc.):**
   `svexvalid` **no te prohíbe** subir Excel, JSON, PDF ni otros formatos si tú los declaras en tu schema de Valibot/Zod. Lo que bloquea automáticamente es la **suplantación de archivos**: por ejemplo, si tu formulario solo acepta `image/png` y alguien renombra un archivo HTML o SVG con `<script>` malicioso a `foto.png`, el servidor lee la firma binaria real del archivo (los primeros 4 KB) y lo rechaza.
2. **Protección contra texto oculto malicioso (sanitización automática):**
   Antes de guardar cualquier texto, `svexvalid` limpia automáticamente caracteres invisibles peligrosos que el usuario normal nunca escribe (como bytes nulos o marcas Unicode que invierten el texto para disfrazar un archivo `virus.exe` como `factura.pdf`), además de bloquear campos maliciosos como `__proto__` que intentan corromper objetos en JavaScript.
3. **Verificación de integridad opcional (`computeFileSha256` + `expectedSha256`):**
   Para documentos críticos (contratos, facturas, KYC), puedes calcular la huella SHA-256 del archivo en el navegador con `computeFileSha256(file)` y pasarla al servidor en `expectedSha256`; el servidor comprueba que el archivo almacenado en Convex sea byte por byte idéntico al original.
4. **Descargas seguras en navegador (`svexFileResponseHeaders`):**
   Si creas un `httpAction` en Convex para que tus usuarios descarguen o vean archivos, `svexFileResponseHeaders(...)` agrega las cabeceras HTTP necesarias (`nosniff`, `CSP sandbox`, descarga forzada para archivos web riesgosos y nombre de archivo limpio) para que el navegador nunca ejecute scripts ocultos en tu dominio.

---

## Guía para IAs / LLMs (`LLMS.md`)

El paquete incluye [`LLMS.md`](./LLMS.md) (disponible tras instalar en `node_modules/svexvalid/LLMS.md`), una guía autocontenida pensada para compartir directamente con asistentes de código (Claude, Gemini, ChatGPT, Cursor, Codex, etc.) para que implementen `svexvalid` correctamente a la primera.

## Licencia

[MIT](./LICENSE)
