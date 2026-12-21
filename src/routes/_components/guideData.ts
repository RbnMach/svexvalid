import type { IconName } from './inspector.js';

export type ValidatorLib = 'valibot' | 'zod';

export type ProjectFileNode = {
	id: string;
	path: string;
	folder: string;
	filename: string;
	scope: 'shared' | 'server' | 'client';
	scopeLabel: string;
	why: string;
	icon: IconName;
	code: Record<ValidatorLib, string>;
};

export type GuideLevel = {
	id: string;
	number: number;
	badge: string;
	title: string;
	summary: string;
	whenToUse: string;
	liveHref: '/formulario' | '/sin-form' | '/archivos' | '/lista-for';
	liveLabel: string;
	schemaFile: string;
	clientFile: string;
	serverFile: string;
	schemaCode: Record<ValidatorLib, string>;
	clientCode: Record<ValidatorLib, string>;
	serverCode: Record<ValidatorLib, string>;
};

export const projectFiles: ReadonlyArray<ProjectFileNode> = [
	{
		id: 'validacion',
		path: 'src/convex/validators/index.ts',
		folder: 'src/convex/validators',
		filename: 'index.ts',
		scope: 'shared',
		scopeLabel: 'Cliente + Servidor',
		why: 'Carpeta dedicada a tus validadores (separada de convex/schema.ts para cero confusión). Escribes cada regla UNA sola vez para Svelte 5 y Convex.',
		icon: 'shield',
		code: {
			valibot: `import * as v from 'valibot';

// 1. Esquema simple sin archivos
export const tareaSchema = v.object({
  texto: v.pipe(v.string('Escribe una tarea'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
  prioridad: v.optional(v.picklist(['alta', 'media', 'baja'])),
  isCompleted: v.boolean()
});

// 2. Esquema con múltiples imágenes (File en cliente -> Id<'_storage'> en Convex)
export const productoSchema = v.object({
  nombre: v.pipe(v.string('Ingresa un nombre'), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
  precio: v.pipe(v.number('Precio inválido'), v.minValue(0.01, 'Debe ser mayor a 0')),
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
});`,
			zod: `import { z } from 'zod';

// 1. Esquema simple sin archivos
export const tareaSchema = z.object({
  texto: z.string('Escribe una tarea').trim().min(3, 'Mínimo 3 caracteres'),
  prioridad: z.enum(['alta', 'media', 'baja']).optional(),
  isCompleted: z.boolean()
});

// 2. Esquema con múltiples imágenes (z.file() de Zod v4)
export const productoSchema = z.object({
  nombre: z.string('Ingresa un nombre').trim().min(3, 'Mínimo 3 caracteres'),
  precio: z.number('Precio inválido').min(0.01, 'Debe ser mayor a 0'),
  imagenesIds: z
    .array(
      z
        .file('Archivo inválido')
        .mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP')
        .max(5 * 1024 * 1024, 'Máximo 5 MB por imagen')
    )
    .max(5, 'Máximo 5 imágenes')
    .optional()
});`
		}
	},
	{
		id: 'schema',
		path: 'src/convex/schema.ts',
		folder: 'src/convex',
		filename: 'schema.ts',
		scope: 'server',
		scopeLabel: 'Solo Servidor',
		why: 'Define tus tablas de Convex y agrega ...svexTables en 1 línea para habilitar svex_upload_guard con metadatos verificados.',
		icon: 'database',
		code: {
			valibot: `import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

export default defineSchema({
  // Agrega la tabla svex_upload_guard (guard activo por defecto;
  // nunca borra archivos ajenos subidos directo a Convex _storage)
  ...svexTables,

  productos: defineTable({
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  }).index('by_nombre', ['nombre'])
});`,
			zod: `import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

export default defineSchema({
  // Agrega la tabla svex_upload_guard en 1 línea (0 configuración extra)
  ...svexTables,

  productos: defineTable({
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  }).index('by_nombre', ['nombre'])
});`
		}
	},
	{
		id: 'uploads',
		path: 'src/convex/svex_upload_guard.ts',
		folder: 'src/convex',
		filename: 'svex_upload_guard.ts',
		scope: 'server',
		scopeLabel: 'Solo Servidor',
		why: 'Único archivo prefijado svex_* que necesita tu backend si subes archivos. Coherente con la tabla svex_upload_guard.',
		icon: 'cloud',
		code: {
			valibot: `import { v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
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
    // Lee ownerId de ctx.auth, size/sha256 de _storage y magic bytes (detectedMime)
    await svexRegisterUpload(ctx, args);
    return null;
  }
});

// Opcional: llámalo desde convex/crons.ts (nombre reservado de Convex)
export const purgarHuerfanos = internalMutation({
  args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
  returns: svexPurgeOrphansReturn,
  handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});`,
			zod: `import { v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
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
    await svexRegisterUpload(ctx, args);
    return null;
  }
});

export const purgarHuerfanos = internalMutation({
  args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
  returns: svexPurgeOrphansReturn,
  handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});`
		}
	},
	{
		id: 'productos',
		path: 'src/convex/productos.ts',
		folder: 'src/convex',
		filename: 'productos.ts',
		scope: 'server',
		scopeLabel: 'Solo Servidor',
		why: 'Sin archivo svex.ts extra: llama a svexValid directo (guard y sniffMime ya vienen activos por defecto; puedes desactivar con { guard: false }).',
		icon: 'code',
		code: {
			valibot: `import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { svexValid, svexDeleteFiles, svexMsg, svexReturn } from 'svexvalid/convex';
import { productoSchema } from './validators';

export const crear = mutation({
  args: {
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    // guard: true (svex_upload_guard) y sniffMime: true vienen activos por defecto.
    // Para desactivar el guard en un caso puntual: svexValid(ctx, schema, args, { guard: false })
    const res = await svexValid(ctx, productoSchema, args);
    if (!res.ok) return res.error;

    const existe = await ctx.db
      .query('productos')
      .withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
      .first();
    if (existe) return await res.fail('nombre', 'Ya existe un producto con ese nombre');

    const id = await ctx.db.insert('productos', res.data);
    await res.commit(); // marca los archivos como claimed en svex_upload_guard
    return svexMsg('success', 'Producto registrado', { id });
  }
});

export const eliminar = mutation({
  args: { id: v.id('productos') },
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('productos', args.id);
    if (actual) await svexDeleteFiles(ctx, actual.imagenesIds);
    await ctx.db.delete('productos', args.id);
    return svexMsg('info', 'Producto eliminado');
  }
});`,
			zod: `import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { svexValid, svexDeleteFiles, svexMsg, svexReturn } from 'svexvalid/convex';
import { productoSchema } from './validators'; // <-- mismo directorio, con Zod v4

export const crear = mutation({
  args: {
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, productoSchema, args);
    if (!res.ok) return res.error;

    const existe = await ctx.db
      .query('productos')
      .withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
      .first();
    if (existe) return await res.fail('nombre', 'Ya existe un producto con ese nombre');

    const id = await ctx.db.insert('productos', res.data);
    await res.commit();
    return svexMsg('success', 'Producto registrado', { id });
  }
});`
		}
	},
	{
		id: 'layout',
		path: 'src/routes/+layout.svelte',
		folder: 'src/routes',
		filename: '+layout.svelte',
		scope: 'client',
		scopeLabel: 'Solo Cliente',
		why: 'Configura upload, registerUpload y toasts UNA sola vez para toda la app SvelteKit; tus formularios quedan en 1 línea.',
		icon: 'layers',
		code: {
			valibot: `<script lang="ts">
  import { setupConvex } from 'convex-svelte';
  import { configureSvexValid } from 'svexvalid';
  import { PUBLIC_CONVEX_URL } from '$app/env/public';
  import { api } from '../convex/_generated/api';

  setupConvex(PUBLIC_CONVEX_URL);

  // Configuración global 1 sola vez: todos los svexValid() la heredan
  configureSvexValid({
    upload: api.svex_upload_guard.generarUrlSubida,
    registerUpload: api.svex_upload_guard.registrarSubida,
    sendUploadFilename: true,
    onMessage: (msg) => console.log(msg.type, msg.text)
  });
</script>`,
			zod: `<script lang="ts">
  import { setupConvex } from 'convex-svelte';
  import { configureSvexValid } from 'svexvalid';
  import { PUBLIC_CONVEX_URL } from '$app/env/public';
  import { api } from '../convex/_generated/api';

  setupConvex(PUBLIC_CONVEX_URL);

  // Idéntico con Zod v4: configura subida, registro y mensajes globales aquí
  configureSvexValid({
    upload: api.svex_upload_guard.generarUrlSubida,
    registerUpload: api.svex_upload_guard.registrarSubida,
    sendUploadFilename: true,
    onMessage: (msg) => console.log(msg.type, msg.text)
  });
</script>`
		}
	},
	{
		id: 'page',
		path: 'src/routes/productos/+page.svelte',
		folder: 'src/routes/productos',
		filename: '+page.svelte',
		scope: 'client',
		scopeLabel: 'Solo Cliente',
		why: 'Tu formulario Svelte 5: importa el mismo productoSchema desde convex/validators, conecta {...p.form} y {...p.field()} y listo.',
		icon: 'form',
		code: {
			valibot: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '../../convex/_generated/api';
  import { productoSchema } from '../../convex/validators';

  // Hereda upload y registerUpload de +layout.svelte automáticamente
  const p = svexValid(productoSchema, api.productos.crear);
</script>

<form {...p.form}>
  <input {...p.field('nombre')} type="text" placeholder="Teclado 75%" />
  {#if p.errors.nombre}<p>{p.errors.nombre}</p>{/if}

  <input {...p.field('precio')} type="number" step="0.01" />
  {#if p.errors.precio}<p>{p.errors.precio}</p>{/if}

  <input {...p.field('imagenesIds')} type="file" multiple />
  {#each p.files('imagenesIds') as img (img.key)}
    <img src={img.previewUrl} alt={img.name} />
    <button type="button" onclick={img.remove}>Quitar</button>
  {/each}

  <button type="submit" disabled={p.pending}>
    {p.uploading ? \`Subiendo \${p.progress().percent}%\` : 'Guardar'}
  </button>
</form>`,
			zod: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '../../convex/_generated/api';
  import { productoSchema } from '../../convex/validators';

  // Exactamente la misma línea con Zod v4 (Standard Schema v1)
  const p = svexValid(productoSchema, api.productos.crear);
</script>

<form {...p.form}>
  <input {...p.field('nombre')} type="text" placeholder="Teclado 75%" />
  {#if p.errors.nombre}<p>{p.errors.nombre}</p>{/if}

  <input {...p.field('precio')} type="number" step="0.01" />
  {#if p.errors.precio}<p>{p.errors.precio}</p>{/if}

  <input {...p.field('imagenesIds')} type="file" multiple />
  {#each p.files('imagenesIds') as img (img.key)}
    <img src={img.previewUrl} alt={img.name} />
    <button type="button" onclick={img.remove}>Quitar</button>
  {/each}

  <button type="submit" disabled={p.pending}>
    {p.uploading ? \`Subiendo \${p.progress().percent}%\` : 'Guardar'}
  </button>
</form>`
		}
	}
];

export const guideLevels: ReadonlyArray<GuideLevel> = [
	{
		id: 'nivel-1',
		number: 1,
		badge: 'Básico · Sin archivos',
		title: 'Tu primer formulario en 3 pasos',
		summary:
			'Cuando solo validas texto, números, fechas o selects, basta la sobrecarga rápida de 2 argumentos svexValid(schema, args): sanea strings automáticamente y hace rollback si falla.',
		whenToUse: 'Tareas, comentarios, login, ajustes de cuenta o cualquier CRUD sin archivos.',
		liveHref: '/lista-for',
		liveLabel: 'Probar en /lista-for (Tareas)',
		schemaFile: 'src/convex/validators/index.ts',
		clientFile: 'src/routes/tareas/+page.svelte',
		serverFile: 'src/convex/tareas.ts',
		schemaCode: {
			valibot: `import * as v from 'valibot';

export const tareaSchema = v.object({
  texto: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
  prioridad: v.optional(v.picklist(['alta', 'media', 'baja'])),
  isCompleted: v.boolean()
});`,
			zod: `import { z } from 'zod';

export const tareaSchema = z.object({
  texto: z.string().trim().min(3, 'Mínimo 3 caracteres'),
  prioridad: z.enum(['alta', 'media', 'baja']).optional(),
  isCompleted: z.boolean()
});`
		},
		clientCode: {
			valibot: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { tareaSchema } from '$convex/validators';

  const f = svexValid(tareaSchema, api.tareas.crear, {
    initial: { texto: '', prioridad: 'media', isCompleted: false }
  });
</script>

<form {...f.form}>
  <input {...f.field('texto')} placeholder="Comprar pan" />
  {#if f.errors.texto}<p>{f.errors.texto}</p>{/if}
  <button type="submit" disabled={f.pending}>Crear tarea</button>
</form>`,
			zod: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { tareaSchema } from '$convex/validators';

  const f = svexValid(tareaSchema, api.tareas.crear, {
    initial: { texto: '', prioridad: 'media', isCompleted: false }
  });
</script>

<form {...f.form}>
  <input {...f.field('texto')} placeholder="Comprar pan" />
  {#if f.errors.texto}<p>{f.errors.texto}</p>{/if}
  <button type="submit" disabled={f.pending}>Crear tarea</button>
</form>`
		},
		serverCode: {
			valibot: `import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { svexValid, svexMsg } from 'svexvalid/convex';
import { tareaSchema } from './validators';

export const crear = mutation({
  args: { texto: v.string(), prioridad: v.optional(v.string()), isCompleted: v.boolean() },
  handler: async (ctx, args) => {
    // 1 línea: sanea strings, valida y lanza ConvexError si algo falla
    const data = await svexValid(tareaSchema, args);
    const id = await ctx.db.insert('tareas', data);
    return svexMsg('success', 'Tarea creada', { id });
  }
});`,
			zod: `import { v } from 'convex/values';
import { mutation } from './_generated/server';
import { svexValid, svexMsg } from 'svexvalid/convex';
import { tareaSchema } from './validators';

export const crear = mutation({
  args: { texto: v.string(), prioridad: v.optional(v.string()), isCompleted: v.boolean() },
  handler: async (ctx, args) => {
    // 1 línea con Zod v4: igual de limpio y atómico
    const data = await svexValid(tareaSchema, args);
    const id = await ctx.db.insert('tareas', data);
    return svexMsg('success', 'Tarea creada', { id });
  }
});`
		}
	},
	{
		id: 'nivel-2',
		number: 2,
		badge: 'Intermedio · Sin <form>',
		title: 'Controles sueltos, modos y validación solo cliente',
		summary:
			'No necesitas una etiqueta <form>. Cada {...f.field()} funciona directo sobre <input>, <select> o <textarea> con los 4 modos (auto, live, blur, submit), validación parcial f.validate(["campo"]) e incluso sin Convex.',
		whenToUse:
			'Barras de búsqueda, filtros de catálogo, asistentes paso a paso o modales sin <form>.',
		liveHref: '/sin-form',
		liveLabel: 'Probar en /sin-form',
		schemaFile: 'src/convex/validators/index.ts',
		clientFile: 'src/routes/filtros/+page.svelte',
		serverFile: 'Sin servidor (o cualquier mutation)',
		schemaCode: {
			valibot: `import * as v from 'valibot';

export const filtroSchema = v.object({
  busqueda: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 letras')),
  minPrecio: v.pipe(v.number(), v.minValue(1, 'Mayor a 0')),
  prioridad: v.picklist(['alta', 'media', 'baja'])
});`,
			zod: `import { z } from 'zod';

export const filtroSchema = z.object({
  busqueda: z.string().trim().min(3, 'Mínimo 3 letras'),
  minPrecio: z.number().min(1, 'Mayor a 0'),
  prioridad: z.enum(['alta', 'media', 'baja'])
});`
		},
		clientCode: {
			valibot: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { filtroSchema } from '$convex/validators';

  // Sin 2do argumento -> validación 100 % local en el navegador
  const f = svexValid(filtroSchema, {
    validateOn: 'live',
    debounce: 200,
    onSuccess: (datos) => console.log('Filtro listo:', datos)
  });
</script>

<div>
  <input {...f.field('busqueda')} />
  <input {...f.field('minPrecio')} type="number" />
  <button type="button" onclick={() => f.validate(['busqueda'])}>Solo búsqueda</button>
  <button type="button" onclick={() => f.submit()}>Aplicar</button>
</div>`,
			zod: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { filtroSchema } from '$convex/validators';

  // Sin 2do argumento -> validación 100 % local con Zod v4
  const f = svexValid(filtroSchema, {
    validateOn: 'live',
    debounce: 200,
    onSuccess: (datos) => console.log('Filtro listo:', datos)
  });
</script>

<div>
  <input {...f.field('busqueda')} />
  <input {...f.field('minPrecio')} type="number" />
  <button type="button" onclick={() => f.validate(['busqueda'])}>Solo búsqueda</button>
  <button type="button" onclick={() => f.submit()}>Aplicar</button>
</div>`
		},
		serverCode: {
			valibot: `// Si además quieres guardarlo en Convex sin <form>,
// simplemente pasa la mutation como 2do argumento:
const nota = svexValid(notaSchema, api.notas.crear, {
  validateOn: 'blur' // 'auto' | 'live' | 'blur' | 'submit'
});

// Y ejecuta nota.submit() desde cualquier botón o evento.`,
			zod: `// Si además quieres guardarlo en Convex sin <form>,
// simplemente pasa la mutation como 2do argumento:
const nota = svexValid(notaSchema, api.notas.crear, {
  validateOn: 'blur' // 'auto' | 'live' | 'blur' | 'submit'
});

// Y ejecuta nota.submit() desde cualquier botón o evento.`
		}
	},
	{
		id: 'nivel-3',
		number: 3,
		badge: 'Intermedio · Solo archivos',
		title: 'Subida de solo archivos e instantánea en onchange',
		summary:
			'Puedes validar un esquema que contenga ÚNICAMENTE un archivo (avatar, recibo, foto) o una lista de archivos, y subirlo de inmediato al elegirlo sin botón Guardar.',
		whenToUse: 'Cambio de foto de perfil, galerías rápidas o dropzones de documentos.',
		liveHref: '/sin-form',
		liveLabel: 'Probar subida instantánea en /sin-form',
		schemaFile: 'src/convex/validators/index.ts',
		clientFile: 'src/routes/avatar/+page.svelte',
		serverFile: 'src/convex/medios.ts',
		schemaCode: {
			valibot: `import * as v from 'valibot';

export const soloArchivoSchema = v.object({
  archivoId: v.pipe(
    v.file('Selecciona una imagen'),
    v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP'),
    v.maxSize(5 * 1024 * 1024, 'Máximo 5 MB')
  )
});`,
			zod: `import { z } from 'zod';

export const soloArchivoSchema = z.object({
  archivoId: z
    .file('Selecciona una imagen')
    .mime(['image/jpeg', 'image/png', 'image/webp'], 'Solo JPG, PNG o WebP')
    .max(5 * 1024 * 1024, 'Máximo 5 MB')
});`
		},
		clientCode: {
			valibot: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { soloArchivoSchema } from '$convex/validators';

  // upload y registerUpload ya vienen configurados en +layout.svelte
  const foto = svexValid(soloArchivoSchema, api.medios.subirSoloArchivo);
</script>

<input
  {...foto.field('archivoId')}
  type="file"
  accept="image/jpeg,image/png,image/webp"
  onchange={() => void foto.submit()}
/>
{#if foto.errors.archivoId}<p>{foto.errors.archivoId}</p>{/if}`,
			zod: `<script lang="ts">
  import { svexValid } from 'svexvalid';
  import { api } from '$convex/_generated/api';
  import { soloArchivoSchema } from '$convex/validators';

  const foto = svexValid(soloArchivoSchema, api.medios.subirSoloArchivo);
</script>

<input
  {...foto.field('archivoId')}
  type="file"
  accept="image/jpeg,image/png,image/webp"
  onchange={() => void foto.submit()}
/>
{#if foto.errors.archivoId}<p>{foto.errors.archivoId}</p>{/if}`
		},
		serverCode: {
			valibot: `export const subirSoloArchivo = mutation({
  args: { archivoId: v.id('_storage') },
  returns: svexReturn(v.object({ id: v.id('test_medios') })),
  handler: async (ctx, args) => {
    // Valida MIME real (magic bytes), tamaño y propiedad en 1 línea
    const res = await svexValid(ctx, soloArchivoSchema, args);
    if (!res.ok) return res.error;

    const id = await ctx.db.insert('test_medios', {
      nombre: 'Mi foto',
      archivoId: res.data.archivoId
    });
    await res.commit();
    return svexMsg('success', 'Archivo guardado', { id });
  }
});`,
			zod: `export const subirSoloArchivo = mutation({
  args: { archivoId: v.id('_storage') },
  returns: svexReturn(v.object({ id: v.id('test_medios') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, soloArchivoSchema, args);
    if (!res.ok) return res.error;

    const id = await ctx.db.insert('test_medios', {
      nombre: 'Mi foto',
      archivoId: res.data.archivoId
    });
    await res.commit();
    return svexMsg('success', 'Archivo guardado', { id });
  }
});`
		}
	},
	{
		id: 'nivel-4',
		number: 4,
		badge: 'Producción · Datos + Archivos',
		title: 'Formulario completo + unicidad con res.fail() y res.commit()',
		summary:
			'Combina campos de texto o número con múltiples archivos. Si una regla de negocio falla después (ej. nombre duplicado), res.fail("nombre", "...") limpia los archivos recién subidos sin dejar huérfanos.',
		whenToUse: 'Catálogos, publicaciones, productos o formularios con adjuntos y reglas de BD.',
		liveHref: '/formulario',
		liveLabel: 'Probar en /formulario',
		schemaFile: 'src/convex/validators/index.ts',
		clientFile: 'src/routes/formulario/+page.svelte',
		serverFile: 'src/convex/productos.ts',
		schemaCode: {
			valibot: `export const productoSchema = v.object({
  nombre: v.pipe(v.string(), v.trim(), v.minLength(3, 'Mínimo 3 caracteres')),
  precio: v.pipe(v.number(), v.minValue(0.01, 'Debe ser mayor a 0')),
  imagenesIds: v.optional(
    v.pipe(
      v.array(v.pipe(v.file(), v.mimeType(['image/jpeg', 'image/png', 'image/webp']), v.maxSize(5 * 1024 * 1024))),
      v.maxLength(5, 'Máximo 5 imágenes')
    )
  )
});`,
			zod: `export const productoSchema = z.object({
  nombre: z.string().trim().min(3, 'Mínimo 3 caracteres'),
  precio: z.number().min(0.01, 'Debe ser mayor a 0'),
  imagenesIds: z
    .array(z.file().mime(['image/jpeg', 'image/png', 'image/webp']).max(5 * 1024 * 1024))
    .max(5, 'Máximo 5 imágenes')
    .optional()
});`
		},
		clientCode: {
			valibot: `const p = svexValid(productoSchema, api.productos.crear, {
  maxTotalBytes: 10 * 1024 * 1024
});

// En el template:
// <form {...p.form}>
//   <input {...p.field('nombre')} />
//   <input {...p.field('precio')} type="number" step="0.01" />
//   <input {...p.field('imagenesIds')} type="file" multiple />
//   <button type="submit" disabled={p.pending}>Guardar</button>
// </form>`,
			zod: `const p = svexValid(productoSchema, api.productos.crear, {
  maxTotalBytes: 10 * 1024 * 1024
});

// Exactamente igual con Zod v4:
// si el servidor responde res.fail('nombre', ...),
// svexValid pinta el error directo en p.errors.nombre`
		},
		serverCode: {
			valibot: `export const crear = mutation({
  args: {
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, productoSchema, args);
    if (!res.ok) return res.error;

    const dup = await ctx.db
      .query('productos')
      .withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
      .first();
    if (dup) {
      return await res.fail('nombre', 'Ya existe un producto con ese nombre');
    }

    const id = await ctx.db.insert('productos', res.data);
    await res.commit();
    return svexMsg('success', 'Producto registrado', { id });
  }
});`,
			zod: `export const crear = mutation({
  args: {
    nombre: v.string(),
    precio: v.number(),
    imagenesIds: v.optional(v.array(v.id('_storage')))
  },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const res = await svexValid(ctx, productoSchema, args);
    if (!res.ok) return res.error;

    const dup = await ctx.db
      .query('productos')
      .withIndex('by_nombre', (q) => q.eq('nombre', res.data.nombre))
      .first();
    if (dup) {
      return await res.fail('nombre', 'Ya existe un producto con ese nombre');
    }

    const id = await ctx.db.insert('productos', res.data);
    await res.commit();
    return svexMsg('success', 'Producto registrado', { id });
  }
});`
		}
	},
	{
		id: 'nivel-5',
		number: 5,
		badge: 'Avanzado · Edición y seguridad',
		title: 'Editar archivos guardados (keepExisting) + 0 huérfanos',
		summary:
			'Al editar, pasa keepExisting: actual.imagenesIds. Las imágenes viejas NO se re-suben ni se re-descargan con sniffMime, y al llamar await res.commit() se borran automáticamente de _storage solo las que el usuario quitó.',
		whenToUse:
			'Pantallas de edición con galería existente, cancelación en vuelo y descargas seguras.',
		liveHref: '/archivos',
		liveLabel: 'Probar en /archivos',
		schemaFile: 'src/convex/http.ts (cabeceras seguras)',
		clientFile: 'src/routes/archivos/+page.svelte',
		serverFile: 'src/convex/productos.ts (editar)',
		schemaCode: {
			valibot: `// En src/convex/http.ts para servir archivos con cabeceras seguras:
import { svexFileResponseHeaders } from 'svexvalid/convex';

const headers = svexFileResponseHeaders(blob.type, nombreArchivo, { inline: false });
// Incluye X-Content-Type-Options: nosniff, CSP sandbox y Content-Disposition saneado`,
			zod: `// En src/convex/http.ts para servir archivos con cabeceras seguras:
import { svexFileResponseHeaders } from 'svexvalid/convex';

const headers = svexFileResponseHeaders(blob.type, nombreArchivo, { inline: false });
// Incluye X-Content-Type-Options: nosniff, CSP sandbox y Content-Disposition saneado`
		},
		clientCode: {
			valibot: `const edit = svexValid(productoSchema, api.productos.editar, {
  maxTotalBytes: 2 * 1024 * 1024,
  initial: () => ({
    nombre: prod.nombre,
    precio: prod.precio,
    imagenesIds: prod.imagenes.map((img) => ({
      storageId: img.storageId,
      url: img.url,
      size: img.size,
      type: img.contentType
    }))
  }),
  extra: () => ({ id: prod._id })
});`,
			zod: `const edit = svexValid(productoSchema, api.productos.editar, {
  maxTotalBytes: 2 * 1024 * 1024,
  initial: () => ({
    nombre: prod.nombre,
    precio: prod.precio,
    imagenesIds: prod.imagenes.map((img) => ({
      storageId: img.storageId,
      url: img.url,
      size: img.size,
      type: img.contentType
    }))
  }),
  extra: () => ({ id: prod._id })
});`
		},
		serverCode: {
			valibot: `export const editar = mutation({
  args: { id: v.id('productos'), nombre: v.string(), precio: v.number(), imagenesIds: v.optional(v.array(v.id('_storage'))) },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('productos', args.id);
    if (!actual) throw new ConvexError('No encontrado');

    const res = await svexValid(ctx, productoSchema, args, {
      keepExisting: actual.imagenesIds
    });
    if (!res.ok) return res.error;

    await ctx.db.patch('productos', args.id, res.data);
    await res.commit(); // borra de _storage las imágenes quitadas y reclama las nuevas
    return svexMsg('Producto actualizado');
  }
});`,
			zod: `export const editar = mutation({
  args: { id: v.id('productos'), nombre: v.string(), precio: v.number(), imagenesIds: v.optional(v.array(v.id('_storage'))) },
  returns: svexReturn(v.object({ id: v.id('productos') })),
  handler: async (ctx, args) => {
    const actual = await ctx.db.get('productos', args.id);
    if (!actual) throw new ConvexError('No encontrado');

    const res = await svexValid(ctx, productoSchema, args, {
      keepExisting: actual.imagenesIds
    });
    if (!res.ok) return res.error;

    await ctx.db.patch('productos', args.id, res.data);
    await res.commit(); // borra de _storage las imágenes quitadas y reclama las nuevas
    return svexMsg('Producto actualizado');
  }
});`
		}
	},
	{
		id: 'nivel-6',
		number: 6,
		badge: 'Pro · Tiempo real y listas',
		title: 'Listas .for(id), hasServerUpdate y campos anidados async',
		summary:
			'Maneja N filas independientes con .for(id), protege ediciones en tiempo real con hasServerUpdate y valida campos anidados (direccion.calle) o slugs asíncronos con cancelación AbortSignal.',
		whenToUse: 'Tablas editables inline, colaboración multi-pestaña y perfiles complejos.',
		liveHref: '/lista-for',
		liveLabel: 'Probar en /lista-for',
		schemaFile: 'src/convex/validators/index.ts',
		clientFile: 'src/routes/lista-for/+page.svelte',
		serverFile: 'src/convex/perfiles.ts',
		schemaCode: {
			valibot: `export const perfilSchema = v.object({
  slug: v.pipe(v.string(), v.trim(), v.minLength(3), v.regex(/^[a-z0-9-]+$/)),
  direccion: v.object({
    calle: v.pipe(v.string(), v.trim(), v.minLength(3)),
    ciudad: v.pipe(v.string(), v.trim(), v.minLength(2))
  }),
  avatarId: v.optional(v.pipe(v.file(), v.mimeType(['image/png', 'image/jpeg'])))
});`,
			zod: `export const perfilSchema = z.object({
  slug: z.string().trim().min(3).regex(/^[a-z0-9-]+$/),
  direccion: z.object({
    calle: z.string().trim().min(3),
    ciudad: z.string().trim().min(2)
  }),
  avatarId: z.file().mime(['image/png', 'image/jpeg']).optional()
});`
		},
		clientCode: {
			valibot: `// 1. Validador asíncrono con AbortSignal + rutas anidadas
const perfil = svexValid(perfilSchema, api.perfiles.crear, {
  validateOn: 'live',
  fieldValidators: {
    slug: async (val, { signal }) => {
      const libre = await convex.query(api.perfiles.slugDisponible, { slug: String(val) });
      if (signal.aborted) return null;
      return libre ? null : 'Este slug ya está en uso';
    }
  }
});

// 2. Edición por fila en {#each} con estado y errores aislados:
// {@const row = editarFila.for(item._id, { initial: item, extra: { id: item._id } })}`,
			zod: `// Exactamente igual con Zod v4:
const perfil = svexValid(perfilSchema, api.perfiles.crear, {
  validateOn: 'live',
  fieldValidators: {
    slug: async (val, { signal }) => {
      const libre = await convex.query(api.perfiles.slugDisponible, { slug: String(val) });
      if (signal.aborted) return null;
      return libre ? null : 'Este slug ya está en uso';
    }
  }
});

// Dot-paths tipados: <input {...perfil.field('direccion.calle')} />`
		},
		serverCode: {
			valibot: `export const slugDisponible = query({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const dup = await ctx.db
      .query('test_perfiles')
      .withIndex('by_slug', (q) => q.eq('slug', args.slug.trim()))
      .first();
    return dup === null;
  }
});`,
			zod: `export const slugDisponible = query({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const dup = await ctx.db
      .query('test_perfiles')
      .withIndex('by_slug', (q) => q.eq('slug', args.slug.trim()))
      .first();
    return dup === null;
  }
});`
		}
	}
];
