import type { CodeTab } from './inspector.js';

// ============================================================================
// RUTA: /formulario — Formulario completo (<form> + Valibot + Convex Storage)
// ============================================================================
export const homeClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5',
		filename: 'src/routes/formulario/+page.svelte',
		code: `<script lang="ts">
  import { svexValid, type SvexValidateMode } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { productoValibotSchema } from '$convex/validators';

  let mode = $state<SvexValidateMode>('auto');
  let debounceMs = $state(300);

  // upload y registerUpload se heredan automáticamente de +layout.svelte
  const p = svexValid(productoValibotSchema, api.test_productos.crear, {
    validateOn: () => mode,
    debounce: () => debounceMs,
    maxTotalBytes: 10 * 1024 * 1024
  });
</script>

<form {...p.form}>
  <input {...p.field('nombre')} type="text" placeholder="Teclado mecánico 75%" />
  {#if p.errors.nombre}<p>{p.errors.nombre}</p>{/if}

  <input {...p.field('precio')} type="number" step="0.01" />
  {#if p.errors.precio}<p>{p.errors.precio}</p>{/if}

  <input {...p.field('imagenesIds')} type="file" multiple />
  {#each p.files('imagenesIds') as img (img.key)}
    <img src={img.previewUrl} alt={img.name} />
    <button type="button" onclick={img.remove}>Quitar</button>
  {/each}

  <button type="submit" disabled={p.pending}>
    {p.uploading ? \`Subiendo \${p.progress().percent}%\` : 'Guardar producto'}
  </button>
</form>`
	},
	{
		id: 'schema',
		label: 'Schema Valibot',
		filename: 'src/convex/validators/index.ts',
		code: `import * as v from 'valibot';

export const productoValibotSchema = v.object({
  nombre: v.pipe(
    v.string('Ingresa un nombre'),
    v.trim(),
    v.minLength(3, 'Mínimo 3 caracteres')
  ),
  precio: v.pipe(
    v.number('Ingresa un precio válido'),
    v.minValue(0.01, 'Debe ser mayor a 0')
  ),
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
});`
	}
];

export const homeServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'mutations',
		label: 'Query + Mutations',
		filename: 'src/convex/test_productos.ts',
		code: `import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import {
  svexValid,
  svexDeleteFiles,
  svexMessageReturn,
  svexMsg,
  svexReturn
} from 'svexvalid/convex';
import { productoValibotSchema } from './validators';

const productoId = v.object({ id: v.id('productos') });

// 1. Consulta en tiempo real (useQuery)
export const listar = query({
  args: {},
  handler: async (ctx) => {
    const docs = await ctx.db.query('productos').order('desc').take(50);
    return await Promise.all(
      docs.map(async (doc) => ({
        ...doc,
        imagenes: await Promise.all(
          (doc.imagenesIds ?? []).map(async (storageId) => ({
            storageId,
            url: await ctx.storage.getUrl(storageId)
          }))
        )
      }))
    );
  }
});

// 2. Crear: guard (svex_upload_guard), sniffMime y sanitizeStrings activos por defecto
export const crear = mutation({
  args: {
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(productoId),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, productoValibotSchema, args);
    if (!res.ok) return res.error;

    const existe = await ctx.db
      .query('productos')
      .withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
      .first();
    // Si falla unicidad, res.fail() borra solo las imágenes recién subidas en svex_upload_guard
    if (existe) return await res.fail('nombre', 'Ya existe un producto con ese nombre');

    const id = await ctx.db.insert('productos', res.data);
    await res.commit(); // marca los archivos como claimed en svex_upload_guard
    return svexMsg('success', 'Producto registrado', { id });
  }
});

// 3. Eliminar: borra documento + archivos de _storage y svex_upload_guard en 1 línea
export const eliminar = mutation({
  args: { id: v.id('productos') },
  returns: svexMessageReturn(productoId),
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('productos', args.id);
    if (!actual) throw new ConvexError('Producto no encontrado');
    await svexDeleteFiles(ctx, actual.imagenesIds);
    await ctx.db.delete('productos', args.id);
    return svexMsg('info', 'Producto eliminado', { id: args.id });
  }
});`
	},
	{
		id: 'schema-svex',
		label: 'schema.ts',
		filename: 'src/convex/schema.ts',
		code: `import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

// Agrega ...svexTables en 1 línea para activar svex_upload_guard
export default defineSchema({
  ...svexTables,
  productos: defineTable({
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  }).index('by_nombre', ['nombre'])
});`
	}
];

// ============================================================================
// RUTA: /sin-form — 3 ejemplos independientes (notas, medios, Zod local)
// ============================================================================
export const notasClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 (0 <form>)',
		filename: 'ControlesSueltos.svelte',
		code: `<script lang="ts">
  import { svexValid, type SvexValidateMode } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { notaValibotSchema } from '$convex/validators';

  let mode = $state<SvexValidateMode>('auto');

  // Sin <form> y sin repetir upload/registerUpload (heredados de +layout.svelte)
  const nota = svexValid(notaValibotSchema, api.test_notas.crear, {
    validateOn: () => mode,
    initial: { categoria: 'idea' }
  });
</script>

<div>
  <input {...nota.field('titulo')} type="text" />
  <select {...nota.field('categoria')}>
    <option value="idea">Idea</option>
    <option value="bug">Bug</option>
    <option value="doc">Doc</option>
  </select>
  <input {...nota.field('adjuntoId')} type="file" />

  <button type="button" onclick={() => nota.validate(['titulo'])}>Solo título</button>
  <button type="button" onclick={() => nota.validate()}>Validar todo</button>
  <button type="button" onclick={() => nota.submit()}>Guardar nota</button>
</div>`
	},
	{
		id: 'schema',
		label: 'Schema Valibot',
		filename: 'src/convex/validators/index.ts',
		code: `import * as v from 'valibot';

export const notaValibotSchema = v.object({
  titulo: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
  categoria: v.picklist(['idea', 'bug', 'doc']),
  detalle: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(240))),
  adjuntoId: v.optional(
    v.pipe(
      v.file('Archivo inválido'),
      v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
      v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB')
    )
  )
});`
	}
];

export const notasServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'convex',
		label: 'Query + Mutations',
		filename: 'src/convex/test_notas.ts',
		code: `import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexDeleteFiles, svexMsg, svexReturn } from 'svexvalid/convex';
import { notaValibotSchema } from './validators';

export const listar = query({
  args: {},
  handler: async (ctx) => {
    const docs = await ctx.db.query('test_notas').order('desc').take(40);
    return await Promise.all(
      docs.map(async (doc) => ({
        ...doc,
        adjuntoUrl: doc.adjuntoId ? await ctx.storage.getUrl(doc.adjuntoId) : null
      }))
    );
  }
});

export const crear = mutation({
  args: {
    titulo: v.string(),
    categoria: v.union(v.literal('idea'), v.literal('bug'), v.literal('doc')),
    detalle: v.optional(v.string()),
    adjuntoId: v.optional(v.id('_storage'))
  },
  returns: svexReturn(v.object({ id: v.id('test_notas') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, notaValibotSchema, args);
    if (!res.ok) return res.error;

    const id = await ctx.db.insert('test_notas', res.data);
    await res.commit();
    return svexMsg('success', 'Nota guardada sin <form>', { id });
  }
});

export const eliminar = mutation({
  args: { id: v.id('test_notas') },
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('test_notas', args.id);
    if (!actual) return svexMsg('info', 'Ya eliminada');
    await svexDeleteFiles(ctx, actual.adjuntoId);
    await ctx.db.delete('test_notas', args.id);
    return svexMsg('info', 'Nota eliminada');
  }
});`
	}
];

export const mediosClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5',
		filename: 'SubidaInstantanea.svelte',
		code: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { medioValibotSchema } from '$convex/validators';

  const instant = svexValid(medioValibotSchema, api.test_medios.subir, {
    initial: { nombre: 'Captura rápida' }
  });
</script>

<!-- Sin <form> ni botón Guardar: valida en cliente y sube al instante -->
<input
  {...instant.field('archivoId')}
  type="file"
  accept="image/jpeg,image/png,image/webp"
  onchange={() => void instant.submit()}
/>`
	},
	{
		id: 'solo-archivo',
		label: 'Solo 1 archivo',
		filename: 'SoloArchivo.svelte',
		code: `// También funciona con esquemas de SOLO archivos (sin ningún campo de texto):
const soloArchivoSchema = v.object({
  archivoId: v.pipe(
    v.file('Selecciona una imagen'),
    v.mimeType(['image/jpeg', 'image/png', 'image/webp']),
    v.maxSize(5 * 1024 * 1024)
  )
});

const foto = svexValid(soloArchivoSchema, api.test_medios.subirSoloArchivo);`
	}
];

export const mediosServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'convex',
		label: 'Query + Mutations',
		filename: 'src/convex/test_medios.ts',
		code: `import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexDeleteFiles, svexMsg, svexReturn } from 'svexvalid/convex';
import { medioValibotSchema, soloArchivoValibotSchema } from './validators';

export const listar = query({
  args: {},
  handler: async (ctx) => {
    const docs = await ctx.db.query('test_medios').order('desc').take(30);
    return await Promise.all(
      docs.map(async (doc) => ({ ...doc, url: await ctx.storage.getUrl(doc.archivoId) }))
    );
  }
});

export const subir = mutation({
  args: { nombre: v.string(), archivoId: v.id('_storage') },
  returns: svexReturn(v.object({ id: v.id('test_medios') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, medioValibotSchema, args);
    if (!res.ok) return res.error;
    const id = await ctx.db.insert('test_medios', res.data);
    await res.commit();
    return svexMsg('success', 'Imagen subida al instante', { id });
  }
});

export const subirSoloArchivo = mutation({
  args: { archivoId: v.id('_storage') },
  returns: svexReturn(v.object({ id: v.id('test_medios') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, soloArchivoValibotSchema, args);
    if (!res.ok) return res.error;
    const id = await ctx.db.insert('test_medios', {
      nombre: 'Archivo rápido',
      archivoId: res.data.archivoId
    });
    await res.commit();
    return svexMsg('success', 'Archivo único guardado', { id });
  }
});`
	}
];

export const zodLocalClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 + Zod v4',
		filename: 'FiltroCatalogoZod.svelte',
		code: `<script lang="ts">
  import { z } from 'zod';
  import { svexValid } from 'svexvalid';

  const filtroSchema = z.object({
    busqueda: z.string().trim().min(3, 'Escribe al menos 3 caracteres'),
    minPrecio: z.number('Ingresa un precio mínimo').min(1, 'Debe ser al menos 1'),
    prioridad: z.enum(['alta', 'media', 'baja']),
    soloDisponibles: z.boolean(),
    orden: z.enum(['recientes', 'precio_asc', 'precio_desc'])
  });

  // Sin 2do argumento (mutationRef): validación pura en cliente
  const pure = svexValid(filtroSchema, {
    validateOn: 'live',
    debounce: 150,
    initial: { prioridad: 'media', soloDisponibles: true, orden: 'recientes' },
    resetOnSuccess: false,
    onSuccess(validData) {
      filtroAplicado = validData;
    }
  });
</script>`
	}
];

export const zodLocalSchemaTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'zod-tipado',
		label: 'Zod v4 (Sin backend)',
		filename: 'filtroSchema.ts',
		code: `import { z } from 'zod';

export const filtroZodSchema = z.object({
  busqueda: z.string().trim().min(3, 'Escribe al menos 3 caracteres'),
  minPrecio: z.number('Ingresa un precio mínimo').min(1, 'Debe ser al menos 1'),
  prioridad: z.enum(['alta', 'media', 'baja']),
  soloDisponibles: z.boolean(),
  orden: z.enum(['recientes', 'precio_asc', 'precio_desc'])
});

export type FiltroValido = z.infer<typeof filtroZodSchema>;`
	}
];

// ============================================================================
// RUTA: /archivos — 3 ejemplos (Presupuesto/Abort, keepExisting, Seguridad)
// ============================================================================
export const archivosBudgetClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5',
		filename: 'SubidaConPresupuesto.svelte',
		code: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { productoValibotSchema } from '$convex/validators';

  // upload y registerUpload se heredan automáticamente de +layout.svelte
  const form = svexValid(productoValibotSchema, api.test_productos.crear, {
    maxTotalBytes: 2 * 1024 * 1024, // Presupuesto combinado de 2 MB
    uploadPurpose: 'producto-archivos'
  });
</script>

<form {...form.form}>
  <input {...form.field('imagenesIds')} type="file" multiple />
  {#if form.uploading}
    <progress value={form.progress().percent} max="100"></progress>
    <button type="button" onclick={form.abortUpload}>Cancelar subida</button>
  {/if}
  <button type="submit" disabled={form.pending}>Subir</button>
</form>`
	}
];

export const archivosBudgetServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'uploads-ts',
		label: 'svex_upload_guard.ts',
		filename: 'src/convex/svex_upload_guard.ts',
		code: `import { internalMutation, mutation } from './_generated/server';
import { v } from 'convex/values';
import {
  svexPurgeOrphanUploads,
  svexPurgeOrphansReturn,
  svexRegisterUpload,
  svexRegisterUploadArgs
} from 'svexvalid/convex';

export const generarUrlSubida = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => await ctx.storage.generateUploadUrl()
});

export const registrarSubida = mutation({
  args: svexRegisterUploadArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    // Guarda ownerId, size, sha256, declaredMime y detectedMime (magic bytes) en svex_upload_guard
    await svexRegisterUpload(ctx, args);
    return null;
  }
});

// Ejecutado por cron cada hora: purga SOLO 'pending' en svex_upload_guard (nunca toca archivos ajenos)
export const purgarHuerfanos = internalMutation({
  args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
  returns: svexPurgeOrphansReturn,
  handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});`
	},
	{
		id: 'crons-ts',
		label: 'crons.ts (opcional)',
		filename: 'src/convex/crons.ts',
		code: `import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

// Nota: Convex exige el nombre exacto convex/crons.ts (archivo opcional)
const crons = cronJobs();

crons.interval(
  'purgar-subidas-huerfanas',
  { hours: 1 },
  internal.svex_upload_guard.purgarHuerfanos,
  { olderThanMs: 60 * 60 * 1000, batchSize: 100 }
);

export default crons;`
	}
];

export const archivosEditClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 (keepExisting)',
		filename: 'EditarImagenesProducto.svelte',
		code: `const editForm = svexValid(productoValibotSchema, api.test_productos.editar, {
  maxTotalBytes: 2 * 1024 * 1024,
  initial: () => ({
    nombre: producto.nombre,
    precio: producto.precio,
    // Las guardadas no se re-suben; añadir nuevas las conserva
    imagenesIds: producto.imagenes.map((img) => ({
      storageId: img.storageId,
      url: img.url ?? undefined,
      size: img.size,
      type: img.contentType
    }))
  }),
  extra: () => ({ id: producto._id })
});`
	}
];

export const archivosEditServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'editar-mutation',
		label: 'productos.editar',
		filename: 'src/convex/test_productos.ts',
		code: `export const editar = mutation({
  args: {
    id: v.id('productos'),
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('productos', args.id);
    if (!actual) throw new ConvexError('Producto no encontrado');

    // guard y sniffMime ya vienen activos por defecto; omite re-descargar keepExisting
    const res = await svexValid(ctx, productoValibotSchema, args, {
      keepExisting: actual.imagenesIds
    });
    if (!res.ok) return res.error;

    await ctx.db.patch('productos', args.id, {
      nombre: res.data.nombre,
      precio: res.data.precio,
      imagenesIds: res.data.imagenesIds?.length ? res.data.imagenesIds : undefined
    });

    // Borra de _storage las imágenes quitadas y marca claimed las nuevas en 1 línea
    await res.commit();
    return svexMsg('Producto actualizado');
  }
});`
	}
];

export const archivosSecurityClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'sha256-client',
		label: 'SHA-256 + svexUpload',
		filename: 'VerificacionCliente.ts',
		code: `import { computeFileSha256, svexUpload } from 'svexvalid';
import { api } from '$convex/_generated/api';

const uploader = svexUpload(api.svex_upload_guard.generarUrlSubida, {
  registerUpload: api.svex_upload_guard.registrarSubida,
  sendUploadFilename: true
});

const hashHex = await computeFileSha256(file);
const storageId = await uploader.send(file);

// Convex compara el SHA-256 enviado vs el hash real en _storage
// en tiempo constante (Hex ↔ Base64) y borra el archivo si fue manipulado.
await convex.mutation(api.test_productos.crear, {
  nombre: 'Producto seguro',
  precio: 45,
  imagenesIds: [storageId],
  expectedSha256: { [storageId]: hashHex }
});`
	}
];

export const archivosSecurityServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svexvalid-sec',
		label: 'svexValid + Guard',
		filename: 'src/convex/test_productos.ts',
		code: `// guard: true (svex_upload_guard), sniffMime: true y sanitizeStrings: true
// ya vienen activos por defecto sin archivos extra:
const res = await svexValid(ctx, productoValibotSchema, args, {
  expectedSha256: args.expectedSha256,
  maxTotalBytes: 2 * 1024 * 1024
});
// Si falla cualquier regla (incluyendo Zod .max(2)):
// svexValid borra SOLO los archivos pending registrados en svex_upload_guard
// (jamás borra archivos subidos directo a Convex fuera de svexvalid).
if (!res.ok) return res.error;

// ¿Necesitas desactivar el guard en un endpoint específico?
// const res = await svexValid(ctx, productoValibotSchema, args, { guard: false });`
	},
	{
		id: 'http-ts',
		label: 'HTTP Action segura',
		filename: 'src/convex/http.ts',
		code: `import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { svexFileResponseHeaders } from 'svexvalid/convex';

const http = httpRouter();

http.route({
  path: '/svex-file',
  method: 'GET',
  handler: httpAction(async (ctx, req) => {
    const id = new URL(req.url).searchParams.get('storageId');
    const blob = id ? await ctx.storage.get(id as never) : null;
    if (!blob) return new Response('No encontrado', { status: 404 });

    const headers = svexFileResponseHeaders(blob.type, 'archivo.png', {
      inline: false
    });
    return new Response(blob, { status: 200, headers });
  })
});

export default http;`
	}
];

// ============================================================================
// RUTA: /lista-for — 4 ejemplos claros (Tiempo real, .for, Tareas, Anidados)
// ============================================================================
export const realtimeClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5',
		filename: 'EditorTiempoReal.svelte',
		code: `<script lang="ts">
  import { useQuery } from 'convex-svelte';
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { productoValibotSchema } from '$convex/validators';

  const productos = useQuery(api.test_productos.listar, {});
  const doc = $derived(productos.data?.[0]);

  const editor = svexValid(productoValibotSchema, api.test_productos.editar, {
    initial: () => (doc ? { nombre: doc.nombre, precio: doc.precio } : undefined),
    extra: () => (doc ? { id: doc._id } : undefined),
    onSuccess: (_res, ctx) => ctx.keep()
  });
</script>

{#if editor.hasServerUpdate}
  <button type="button" onclick={editor.syncServerData}>
    Cargar cambios del servidor
  </button>
{/if}`
	}
];

export const forListClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 (.for)',
		filename: 'ListaProductosFor.svelte',
		code: `<script lang="ts">
  import { svexValid, svexMutation } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { productoValibotSchema } from '$convex/validators';

  const editarFila = svexValid(productoValibotSchema, api.test_productos.editar, {
    extra: () => undefined
  });
  const eliminar = svexMutation(api.test_productos.eliminar);
</script>

{#each productos as item (item._id)}
  {@const row = editarFila.for(item._id, {
    initial: { nombre: item.nombre, precio: item.precio },
    extra: { id: item._id }
  })}
  {@const del = eliminar.for(item._id)}

  <form {...row.form}>
    <input {...row.field('nombre')} />
    <button type="submit" disabled={row.pending}>Guardar</button>
    <button type="button" disabled={del.pending} onclick={() => del.run({ id: item._id })}>
      Eliminar
    </button>
  </form>
{/each}`
	}
];

export const tareasClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 + Zod v4',
		filename: 'TareasCrud.svelte',
		code: `<script lang="ts">
  import { svexValid, svexMutation } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { tareaZodSchema } from '$convex/validators';

  const nuevaTarea = svexValid(tareaZodSchema, api.test_tareas.crear, {
    initial: { texto: '', prioridad: 'media', isCompleted: false }
  });
  const toggleTarea = svexMutation(api.test_tareas.toggle);
  const borrarTarea = svexMutation(api.test_tareas.eliminar);
</script>`
	},
	{
		id: 'schema',
		label: 'Schema Zod v4',
		filename: 'src/convex/validators/index.ts',
		code: `import { z } from 'zod';

export const tareaZodSchema = z.object({
  texto: z.string().trim().min(3, 'Mínimo 3 caracteres').max(120),
  prioridad: z.enum(['alta', 'media', 'baja']).optional(),
  isCompleted: z.boolean()
});`
	}
];

export const tareasServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'convex',
		label: 'Query + Mutations',
		filename: 'src/convex/test_tareas.ts',
		code: `import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexMessageReturn, svexMsg } from 'svexvalid/convex';
import { tareaZodSchema } from './validators';

export const listar = query({
  args: {},
  handler: async (ctx) => await ctx.db.query('tareas').order('desc').take(50)
});

export const crear = mutation({
  args: {
    texto: v.string(),
    prioridad: v.optional(v.union(v.literal('alta'), v.literal('media'), v.literal('baja'))),
    isCompleted: v.boolean()
  },
  returns: svexMessageReturn(v.object({ id: v.id('tareas') })),
  handler: async (ctx, args) => {
    // 1 línea: sanea strings por defecto y lanza ConvexError con rollback atómico
    const data = await svexValid(tareaZodSchema, args);
    const id = await ctx.db.insert('tareas', data);
    return svexMsg('success', 'Tarea creada', { id });
  }
});`
	}
];

export const perfilClientTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'svelte',
		label: 'Svelte 5 + Async',
		filename: 'PerfilAnidado.svelte',
		code: `<script lang="ts">
  import { useConvexClient } from 'convex-svelte';
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { perfilValibotSchema } from '$convex/validators';

  const convex = useConvexClient();

  const perfil = svexValid(perfilValibotSchema, api.test_perfiles.crear, {
    validateOn: 'live',
    debounce: 180,
    initial: { rol: 'editor', activo: true, tags: ['svelte'] },
    fieldValidators: {
      slug: async (val, { signal }) => {
        const ok = await convex.query(api.test_perfiles.slugDisponible, { slug: String(val) });
        if (signal.aborted) return null;
        return ok ? null : 'Este slug ya está en uso';
      }
    }
  });
</script>`
	},
	{
		id: 'schema',
		label: 'Schema Valibot',
		filename: 'src/convex/validators/index.ts',
		code: `export const perfilValibotSchema = v.object({
  slug: v.pipe(v.string(), v.trim(), v.minLength(3), v.regex(/^[a-z0-9-]+$/)),
  nombre: v.pipe(v.string(), v.trim(), v.minLength(2)),
  edad: v.pipe(v.number(), v.integer(), v.minValue(18), v.maxValue(120)),
  direccion: v.object({
    calle: v.pipe(v.string(), v.trim(), v.minLength(3)),
    ciudad: v.pipe(v.string(), v.trim(), v.minLength(2))
  }),
  avatarId: v.optional(
    v.pipe(v.file(), v.mimeType(['image/png', 'image/jpeg', 'image/webp']))
  )
});`
	}
];

export const perfilServerTabs: ReadonlyArray<CodeTab> = [
	{
		id: 'convex',
		label: 'Queries + Mutations',
		filename: 'src/convex/test_perfiles.ts',
		code: `import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexDeleteFiles, svexMsg, svexReturn } from 'svexvalid/convex';
import { perfilValibotSchema } from './validators';

export const slugDisponible = query({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('test_perfiles')
      .withIndex('by_slug', (q) => q.eq('slug', args.slug.trim()))
      .first();
    return existing === null;
  }
});

export const crear = mutation({
  args: { /* campos de test_perfiles */ },
  returns: svexReturn(v.object({ id: v.id('test_perfiles') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, perfilValibotSchema, args);
    if (!res.ok) return res.error;

    const dup = await ctx.db
      .query('test_perfiles')
      .withIndex('by_slug', (q) => q.eq('slug', res.data.slug))
      .first();
    if (dup) return await res.fail('slug', 'Este slug ya está en uso');

    const id = await ctx.db.insert('test_perfiles', res.data);
    await res.commit();
    return svexMsg('success', 'Perfil creado', { id });
  }
});`
	}
];
