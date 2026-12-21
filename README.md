# `svexvalid`

[![npm version](https://img.shields.io/npm/v/svexvalid?color=0ea5e9&label=npm)](https://www.npmjs.com/package/svexvalid)
[![license](https://img.shields.io/npm/l/svexvalid?color=10b981)](./LICENSE)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00)](https://svelte.dev)
[![Standard Schema v1](https://img.shields.io/badge/Standard%20Schema-v1-6366f1)](https://standardschema.dev)

🌐 **Language / Idioma:** **English** · [Español](./README.es.md)

Reactive **client ↔ server** validation and **headless** secure file uploads for **Svelte 5 + SvelteKit + Convex**, compatible with **Valibot v1, Zod v4, and any Standard Schema v1 library**.

Write your validation rules **once** and use **`svexValid()`** on both ends: inside `<form>`, with standalone controls without `<form>`, with single or multiple files, in editable lists, or in 100% client-only forms without Convex.

---

## Installation

```bash
# With Valibot v1 (recommended)
npm install svexvalid valibot

# Or with Zod v4
npm install svexvalid zod
```

**Peer dependencies:**

- `svelte >= 5.29.0`
- `convex >= 1.17.0` and `convex-svelte >= 0.10.0` _(optional if you only use client-side `svexValid(schema)` without a backend)_

---

## Quick map: what each function does and where it runs

### Frontend — `import { ... } from 'svexvalid'`

| Function                              | Purpose                                                                                                                            |
| :------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------- |
| `svexValid(schema, mutation?, opts?)` | Creates the reactive form controller (handles values, per-field errors, file uploads, and Convex submission).                      |
| `configureSvexValid(config)`          | Optional global configuration (called once in `+layout.svelte` so you don't repeat `upload`, `registerUpload`, or toast handlers). |
| `svexMutation(mutation, opts?)`       | For standalone action buttons outside forms (delete, toggle, like) with double-click lock and `.for(id)`.                          |
| `svexUpload(source, opts?)`           | Manual file upload controller outside forms with real progress (`%` & bytes) and cancellation.                                     |
| `computeFileSha256(file)`             | _(Optional)_ Computes a file's SHA-256 checksum in the browser to verify integrity byte-for-byte on the server.                    |

### Backend — `import { ... } from 'svexvalid/convex'` _(0 KB of Svelte, 0 browser APIs)_

| Function                                        | Purpose                                                                                                                                                                                  |
| :---------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svexValid(schema, args)`                       | **Without files:** sanitizes strings, validates the schema, and throws `ConvexError` with per-field issues if validation fails.                                                          |
| `svexValid(ctx, schema, args, [opts,] fn)`      | **With files:** validates fields + real stored files, cleans up invalid uploads on failure, intercepts `svexFail(...)`, and automatically runs `commit()` once `fn(data)` succeeds.      |
| `svexFail(...)`                                 | **One function for all custom errors:** `svexFail('General error')`, `svexFail('field', 'Message')`, or `svexFail({ email: 'Taken', slug: 'In use' })`. Works identically with/no files. |
| `svexMsg(type, text, data?)`                    | Returns a structured message (`success`, `info`, `warning`, `error`) received by the client in `f.message` and `onMessage`.                                                              |
| `svexReturn(dataValidator?)`                    | _(Optional, only if you declare `returns:` in Convex)_ 1-line helper for file mutations that return either validation errors or `svexMsg(...)`.                                          |
| `svexTables`                                    | Mounts the `svex_upload_guard` table in 1 line inside `convex/schema.ts` to track uploaded files safely.                                                                                 |
| `svexRegisterUpload` / `svexRegisterUploadArgs` | Registers a freshly uploaded file in `svex_upload_guard`, recording ownership and verifying real magic bytes on the server.                                                              |
| `svexDeleteFiles(ctx, ids)`                     | Deletes 1 or more files from `_storage` **and** removes their matching rows in `svex_upload_guard`.                                                                                      |
| `svexPurgeOrphanUploads(ctx, opts?)`            | Cron helper that cleans abandoned uploads left behind before form submission without ever touching non-`svexvalid` files.                                                                |
| `svexPurgeOrphansReturn`                        | Convex `returns:` validator for `svexPurgeOrphanUploads` (`{ purgedCount: number, storageIds: string[] }`).                                                                              |
| `svexFileResponseHeaders(...)`                  | Builds hardened HTTP response headers when serving or downloading files from a Convex `httpAction`.                                                                                      |
| `createSvex(defaults)`                          | Creates a preconfigured server instance so you don't repeat shared options in every mutation.                                                                                            |
| `svexSafeValid(schema, input)`                  | Same as `svexValid(schema, input)`, returning `{ ok, data }` or `{ ok: false, issues }` without throwing.                                                                                |

---

## Level 1 — Basic validation without files

### 1. Define your schema once (`convex/validators/tasks.ts`)

```ts
import * as v from 'valibot';
// Works identically with Zod v4:
// import { z } from 'zod';

export const taskSchema = v.object({
	title: v.pipe(v.string(), v.trim(), v.minLength(3, 'At least 3 characters')),
	hours: v.pipe(v.number('Enter a valid number'), v.minValue(1, 'At least 1 hour')),
	priority: v.picklist(['low', 'medium', 'high'], 'Choose a valid priority')
});
```

### 2. Validate inside your Convex mutation (`convex/tasks.ts`)

```ts
import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexFail, svexMsg } from 'svexvalid/convex';
import { taskSchema } from './validators/tasks';

export const create = mutation({
	args: {
		title: v.string(),
		hours: v.number(),
		priority: v.union(v.literal('low'), v.literal('medium'), v.literal('high'))
	},
	handler: async (ctx, args) => {
		// 1) Sanitizes strings & validates against the shared schema.
		// On failure, throws a structured ConvexError ({ field -> Valibot/Zod message })
		// and Convex automatically rolls back any DB writes.
		const data = await svexValid(taskSchema, args);

		// 2) Business rule: one unified svexFail works for 1 field, multiple fields, or $form
		const existing = await ctx.db
			.query('tasks')
			.withIndex('by_title', (q) => q.eq('title', data.title))
			.first();
		if (existing) {
			svexFail('title', 'A task with that title already exists');
		}
		// You can also use:
		// svexFail('You do not have permission to create tasks');      -> global error (f.errors.$form)
		// svexFail({ title: 'Duplicate', hours: 'Exceeds your quota' }); -> multiple inputs at once

		const id = await ctx.db.insert('tasks', data);
		return svexMsg('success', 'Task created', { id });
	}
});
```

> **How do server errors show up on the client?**
> When `svexValid(taskSchema, args)` or `svexFail('title', '...')` throws `ConvexError`, the client controller catches it automatically, maps each message to its exact field (`f.errors.title`, `f.errors.hours`, `f.errors.priority`), sets `aria-invalid="true"`, and focuses the first invalid control.
> For example, if `hours` arrives as `0` on the server, the user sees the exact Valibot/Zod message (`"At least 1 hour"`) right beneath the `hours` input.
>
> **How do Convex `args:` and `svexValid` work together?**
> In Convex, `args:` always runs **before** the `handler` as a wire-level type firewall (`v.string()`, `v.number()`, `v.id('_storage')`) and powers `api.*` type inference.
>
> - In normal UI usage with `svexvalid`, the shared schema validates types **first in the browser**, so Valibot/Zod error messages appear immediately beneath each input before contacting Convex.
> - All content & business rules (min/max length, email, ranges, files, magic bytes, and `svexFail(...)`) pass `args:`, run inside the `handler`, and render on their exact input.
> - If someone tampers with a raw request outside your UI and sends text where `args:` expects `v.number()`, Convex rejects it before the `handler` runs (in production Convex returns `"Server Error"`, surfaced in `f.serverError` rather than on a specific input). If an endpoint must accept flexible types even from non-client callers, declare `v.union(v.number(), v.string())` in `args:` and validate the details in your shared schema.

### 3. Connect your Svelte 5 view (`src/routes/tasks/+page.svelte`)

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { taskSchema } from '../../convex/validators/tasks.js';

	const f = svexValid(taskSchema, api.tasks.create);
</script>

<form {...f.form}>
	<input {...f.field('title')} type="text" placeholder="Title" />
	{#if f.errors.title}<p>{f.errors.title}</p>{/if}

	<input {...f.field('hours')} type="number" />
	{#if f.errors.hours}<p>{f.errors.hours}</p>{/if}

	<select {...f.field('priority')}>
		<option value="low">Low</option>
		<option value="medium">Medium</option>
		<option value="high">High</option>
	</select>
	{#if f.errors.priority}<p>{f.errors.priority}</p>{/if}

	<button type="submit" disabled={f.pending}>
		{f.pending ? 'Saving...' : 'Create task'}
	</button>
</form>
```

> **Why don't you need `bind:value`?**
> Just write standard HTML controls with their regular `type` attribute (`type="text"`, `type="number"`, `type="checkbox"`, `type="file"`, etc.) and spread `{...f.field('name')}`. `svexvalid` detects the native control type from the DOM element, keeps `f.data` in sync automatically, and adds `aria-invalid="true"` whenever an error exists.
> For radio buttons, pass the option value as the second argument: `<input {...f.field('role', 'admin')} type="radio" />`.

---

## Level 2 — Without `<form>`, client-only, or SvelteKit `+server.ts` endpoints

If you prefer standalone controls without `<form>` (inside a modal, a client-only flow, or submitting to a SvelteKit `POST /api/...` endpoint validated with `svexSafeValid`):

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { contactSchema } from '$lib/validators/contact';

	// Async 2nd-arg handler: keeps f.pending === true, maps { issues } from svexSafeValid, and skips reset on error
	const f = svexValid(contactSchema, async (data, ctx) => {
		const res = await fetch('/api/contact', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(data)
		});
		const json = await res.json();
		if (!res.ok) {
			if (Array.isArray(json?.issues)) {
				ctx.setIssues(json.issues); // or return json directly
				return;
			}
			ctx.fail(json?.message ?? 'Could not submit form');
		}
		return json;
	});
</script>

<div>
	<input {...f.field('email')} type="email" />
	{#if f.errors.email}<p>{f.errors.email}</p>{/if}
	<button type="button" disabled={f.pending} onclick={() => f.submit()}>Send</button>
</div>
```

---

## Level 3 — Secure file uploads (0 orphan files)

In Convex, browsers upload files directly to `_storage` first and then call your mutation with each `storageId`. To prevent abandoned files and cross-user tampering, `svexvalid` uses a lightweight tracking table named **`svex_upload_guard`**:

1. **Ownership & purpose tracking (`purpose`):** records who uploaded each file and what entity it belongs to (e.g. `'avatar'` or `'product'`), preventing users from attaching or deleting someone else's files or replaying already-claimed files.
2. **Real content verification:** upon registration, the server inspects the actual binary magic bytes (not just the `.png` extension) and caches the verified MIME type so it doesn't have to re-read the blob later.
3. **100% safe cleanup:** when validation fails or a user abandons a form, `svexvalid` deletes **only** files tracked in `svex_upload_guard`, never touching unrelated files uploaded by other parts of your app.

### Step 1 — Add `...svexTables` to `convex/schema.ts`

```ts
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { svexTables } from 'svexvalid/convex';

export default defineSchema({
	...svexTables, // automatically mounts the "svex_upload_guard" table
	profiles: defineTable({
		name: v.string(),
		avatarId: v.optional(v.id('_storage')) // single-file example
	}),
	products: defineTable({
		name: v.string(),
		price: v.number(),
		imageIds: v.optional(v.array(v.id('_storage'))) // multi-file example
	}).index('by_name', ['name']),
	tickets: defineTable({
		message: v.string(),
		attachmentId: v.optional(v.id('_storage')) // public upload example (no login)
	})
});
```

### Step 2 — Upload endpoints: restricted vs public uploads (`convex/svex_upload_guard.ts`)

> **Access control stays in your hands:** `svexvalid` gives you `svexRegisterUpload` to track and verify uploaded files, while **you define who is allowed to upload inside each `handler`**. Depending on your app, that check can be an authenticated session, a role/permission, a per-account quota, an API key, a temporary token, or an open public form (for example protected by rate limiting or captcha).

```ts
import { ConvexError, v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
import {
	svexPurgeOrphanUploads,
	svexPurgeOrphansReturn,
	svexRegisterUpload,
	svexRegisterUploadArgs
} from 'svexvalid/convex';

// ✅ RESTRICTED ACCESS EXAMPLE (checks login here; adapt to your own rules: roles, quotas, tokens, etc.)
export const generateUploadUrl = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('You must sign in to upload files');
		return await ctx.storage.generateUploadUrl();
	}
});

export const registerUpload = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('You must sign in to register files');
		// Automatically records ownerId = user.subject, real size, SHA-256, and verified MIME type
		await svexRegisterUpload(ctx, args);
		return null;
	}
});

// 🌐 PUBLIC EXAMPLE (optional): for open forms without login (e.g. support tickets)
// You can add rate limiting or captcha validation before returning the upload URL.
export const generatePublicUploadUrl = mutation({
	args: {},
	returns: v.string(),
	handler: async (ctx) => {
		return await ctx.storage.generateUploadUrl();
	}
});

export const registerPublicUpload = mutation({
	args: svexRegisterUploadArgs,
	returns: v.null(),
	handler: async (ctx, args) => {
		// Pin purpose on the server so public uploads are accepted ONLY in "tickets"
		await svexRegisterUpload(ctx, { ...args, purpose: 'public_ticket' });
		return null;
	}
});

// 🧹 Optional cron job: cleans up files uploaded by users who never submitted the form
export const purgeOrphans = internalMutation({
	args: { olderThanMs: v.optional(v.number()), batchSize: v.optional(v.number()) },
	returns: svexPurgeOrphansReturn,
	handler: async (ctx, args) => await svexPurgeOrphanUploads(ctx, args)
});
```

> **Token-authorized public uploads (`uploadArgs` / `registerUploadArgs`):** if an unauthenticated flow validates a single-use opaque token, pass `uploadArgs: () => ({ id, token })` and `registerUploadArgs: () => ({ id, token })` on the client and spread `...svexRegisterUploadArgs` in your `registerUpload` Convex mutation `args`.

### Step 3 — Configure defaults once (`src/routes/+layout.svelte`)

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
		// Default mutation used to request a signed Convex upload URL
		upload: api.svex_upload_guard.generateUploadUrl,

		// Mutation that registers each uploaded file in `svex_upload_guard` immediately after upload
		registerUpload: api.svex_upload_guard.registerUpload,

		// (Optional) When true, also sends the original filename (e.g. "invoice.pdf")
		// to store it sanitized in `svex_upload_guard` for safe downloads later
		sendUploadFilename: true,

		// (Optional) Global receiver for every `svexMsg(...)` returned by any form.
		// Wire your toast library (svelte-sonner, etc.) once right here
		onMessage: (msg) => console.log(msg.type, msg.text)

		// Other global defaults available:
		// validateOn: 'auto' | 'live' | 'blur' | 'submit' | 'eager'
		// debounce: 300, uploadConcurrency: 4, uploadTimeoutMs: 30000, autoFocusOnError: true
	});
</script>

{@render children()}
```

> **Mixing restricted and public forms in the same app:**
> Your global config points to the restricted mutations by default; on a specific public form, simply override `upload` and `registerUpload`:
>
> ```ts
> const fTicket = svexValid(ticketSchema, api.tickets.createPublic, {
> 	upload: api.svex_upload_guard.generatePublicUploadUrl,
> 	registerUpload: api.svex_upload_guard.registerPublicUpload
> });
> ```

### Step 4 — Validate and save files automatically with `svexValid(ctx, schema, args, async (data) => ...)`

Wrap your mutation logic inside the `svexValid(...)` callback and **the entire file lifecycle runs automatically**:

- If validation fails, **your callback never executes**, invalid uploads are deleted automatically, and the client renders each Valibot/Zod message under its exact input.
- If a business rule rejects the request (1 field, multiple fields, or `$form`), call the **exact same `svexFail(...)`** _before_ writing to the database (`ctx.db.insert` / `ctx.db.patch`): `svexvalid` catches it, deletes freshly uploaded files without rolling back `_storage.delete`, and returns the field errors to the client.
- When your callback finishes cleanly, `svexvalid` automatically marks the new files as `claimed` and, on edits, deletes any removed `keepExisting` files from `_storage`.

> **What is `returns: svexReturn(...)` for?**
> Declaring `returns:` on a Convex mutation is optional (it validates the return value). Because a file mutation returns **two shapes** — `{ __svex: 'validation', issues }` on validation failure, or `{ __svex: 'message', type, text, data }` on success — writing that `v.union(...)` by hand takes ~12 repetitive lines. `svexReturn(v.object({ id: v.id('products') }))` generates that exact `v.union(...)` in 1 line. _(If you don't declare `returns:` on your Convex mutations, you can omit it.)_

#### Example A — Single file (restricted, e.g. profile avatar)

```ts
// convex/validators/profiles.ts
import * as v from 'valibot';

export const profileSchema = v.object({
	name: v.pipe(v.string(), v.trim(), v.minLength(2, 'At least 2 characters')),
	avatarId: v.optional(
		v.pipe(
			v.file('Invalid file'),
			v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'JPG, PNG, or WebP only'),
			v.maxSize(2 * 1024 * 1024, 'Max 2 MB')
		)
	)
});
```

```ts
// convex/profiles.ts
import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { svexValid, svexMsg, svexReturn } from 'svexvalid/convex';
import { profileSchema } from './validators/profiles';

export const create = mutation({
	args: {
		name: v.string(),
		avatarId: v.optional(v.id('_storage'))
	},
	returns: svexReturn(v.object({ id: v.id('profiles') })),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('Not authenticated');

		return await svexValid(
			ctx,
			profileSchema,
			args,
			// Require the file to be registered in svex_upload_guard and owned by this user
			{ guard: { requireRegistered: true, purpose: 'avatar' } },
			async (data) => {
				const id = await ctx.db.insert('profiles', data);
				return svexMsg('success', 'Profile saved', { id });
			}
		);
	}
});
```

#### Example B — Multiple files (e.g. product gallery)

```ts
// convex/validators/products.ts
import * as v from 'valibot';

export const productSchema = v.object({
	name: v.pipe(v.string(), v.trim(), v.minLength(3, 'At least 3 characters')),
	price: v.pipe(v.number('Enter a valid price'), v.minValue(0.01, 'Must be greater than 0')),
	imageIds: v.optional(
		v.pipe(
			v.array(
				v.pipe(
					v.file('Invalid file'),
					v.mimeType(['image/jpeg', 'image/png', 'image/webp'], 'JPG, PNG, or WebP only'),
					v.maxSize(5 * 1024 * 1024, 'Max 5 MB per image') // INDIVIDUAL limit
				)
			),
			v.maxLength(5, 'Max 5 images')
		)
	)
});
```

```ts
// convex/products.ts
import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { svexValid, svexFail, svexMsg, svexReturn } from 'svexvalid/convex';
import { productSchema } from './validators/products';

export const create = mutation({
	args: {
		name: v.string(),
		price: v.number(),
		imageIds: v.optional(v.array(v.id('_storage')))
	},
	returns: svexReturn(v.object({ id: v.id('products') })),
	handler: async (ctx, args) => {
		const user = await ctx.auth.getUserIdentity();
		if (!user) throw new ConvexError('Not authenticated');

		return await svexValid(
			ctx,
			productSchema,
			args,
			// Optional: if each file allows 5 MB (5×5 = 25 MB), this caps the combined TOTAL at 15 MB
			{ maxTotalBytes: 15 * 1024 * 1024 },
			async (data) => {
				const exists = await ctx.db
					.query('products')
					.withIndex('by_name', (q) => q.eq('name', data.name))
					.first();
				// Same svexFail as always: automatically cleans up freshly uploaded files
				if (exists) svexFail('name', 'A product with that name already exists');

				const id = await ctx.db.insert('products', data);
				return svexMsg('success', 'Product saved', { id });
			}
		);
	}
});
```

#### Example C — Open/public upload without login (e.g. support ticket form)

```ts
// convex/tickets.ts
import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { svexValid, svexMsg, svexReturn } from 'svexvalid/convex';
import { ticketSchema } from './validators/tickets';

export const createPublic = mutation({
	args: { message: v.string(), attachmentId: v.optional(v.id('_storage')) },
	returns: svexReturn(v.object({ id: v.id('tickets') })),
	handler: async (ctx, args) =>
		svexValid(
			ctx,
			ticketSchema,
			args,
			// Only accepts files registered via registerPublicUpload (purpose: 'public_ticket')
			{ guard: { requireRegistered: true, purpose: 'public_ticket' } },
			async (data) => {
				const id = await ctx.db.insert('tickets', data);
				return svexMsg('success', 'Ticket submitted', { id });
			}
		)
});
```

### Step 5 — Svelte 5 view with preview, progress, and cancellation

```html
<script lang="ts">
	import { svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { productSchema } from '../../convex/validators/products.js';

	const f = svexValid(productSchema, api.products.create, {
		// Optional (useful for multiple files): blocks uploads before starting if total exceeds 15 MB
		maxTotalBytes: 15 * 1024 * 1024
	});
</script>

<form {...f.form}>
	<input {...f.field('name')} type="text" />
	{#if f.errors.name}<p>{f.errors.name}</p>{/if}

	<input {...f.field('price')} type="number" step="0.01" />
	{#if f.errors.price}<p>{f.errors.price}</p>{/if}

	<input
		{...f.field('imageIds')}
		type="file"
		multiple
		accept="image/jpeg,image/png,image/webp"
	/>
	{#if f.errors.imageIds}<p>{f.errors.imageIds}</p>{/if}

	{#each f.files('imageIds') as item (item.key)}
		<div>
			{#if item.previewUrl}<img src={item.previewUrl} alt={item.name} width="64" />{/if}
			<span>{item.name}</span>
			<button type="button" onclick={item.remove}>Remove</button>
		</div>
	{/each}

	{#if f.uploading}
		<p>Uploading {f.progress().percent}% ({f.progress().loaded}/{f.progress().total} B)</p>
		<button type="button" onclick={f.abortUpload}>Cancel</button>
	{/if}

	{#if f.errors.$form}<p>{f.errors.$form}</p>{/if}

	<button type="submit" disabled={f.pending}>Save</button>
</form>
```

> **Why does `maxTotalBytes` exist when the schema already has `maxSize`?**
> `maxSize(5 MB)` validates **each individual file**. If a field allows 5 files, they could total 25 MB. `maxTotalBytes` caps the **combined sum of all files in the form** (on the client before uploading anything and again on the server). If your form only uploads 1 file, you don't need it.

---

## Deleting files properly (`svexDeleteFiles` and partial edits)

When deleting files in Convex, you want to remove both the blob in `_storage` and its tracking row in `svex_upload_guard`. Use **`svexDeleteFiles(ctx, ids)`**, which accepts either **a single ID** (`current.avatarId`) or **an array of IDs** (`current.imageIds`):

```ts
// 1) Delete the whole record together with ALL its files (works for 1 or many)
export const remove = mutation({
	args: { id: v.id('products') },
	handler: async (ctx, args) => {
		const current = await ctx.db.get('products', args.id);
		if (current) {
			await svexDeleteFiles(ctx, current.imageIds); // deletes from _storage + svex_upload_guard
			await ctx.db.delete('products', args.id);
		}
		return svexMsg('info', 'Product deleted');
	}
});

// 2) Delete just 1 specific photo out of 5 on a record ("Delete this photo" button)
export const removeOnePhoto = mutation({
	args: { productId: v.id('products'), photoId: v.id('_storage') },
	handler: async (ctx, args) => {
		const current = await ctx.db.get('products', args.productId);
		if (!current) return;

		await svexDeleteFiles(ctx, args.photoId); // deletes only that photo
		const remaining = (current.imageIds ?? []).filter((id) => id !== args.photoId);
		await ctx.db.patch('products', args.productId, { imageIds: remaining });
	}
});
```

> **When removing 1 or 2 out of 3–5 photos inside an edit form:** you don't have to diff anything manually. Pass `{ keepExisting: current.imageIds }` to `svexValid(ctx, schema, args, { keepExisting }, async (data) => ...)` — once your callback finishes, `svexvalid` diffs the arrays and deletes **only the removed photos** automatically (or all of them if the user cleared the gallery).

---

## Level 4 — Real-world advanced patterns

### 1. Editing a record that had 3 files when the user removes 1

Here is the complete flow when a product had `[photo1, photo2, photo3]` and the user removes `photo2` (leaving `[photo1, photo3]`):

1. **In the browser:** clicking "Remove" on `photo2` updates `f.data.imageIds` to `[photo1, photo3]`. On submit, `svexvalid` validates that the 2 remaining photos still satisfy the schema (such as `minLength` / `maxLength`) and sends `['photo1', 'photo3']` **without re-uploading anything**.
2. **In Convex:** `svexValid` receives `{ keepExisting: current.imageIds }` (`[photo1, photo2, photo3]`), validates the payload, and runs your `ctx.db.patch(...)`.
3. **Automatic cleanup:** when the callback finishes without errors, `svexvalid` compares `keepExisting` against what was saved and **deletes only `photo2`** from `_storage` and `svex_upload_guard`, leaving `photo1` and `photo3` untouched. If anything fails beforehand (e.g. `svexFail(...)` or an invalid new upload), **none of the 3 existing photos are ever deleted**.

```ts
// Server: convex/products.ts
export const edit = mutation({
	args: {
		id: v.id('products'),
		name: v.string(),
		price: v.number(),
		imageIds: v.optional(v.array(v.id('_storage')))
	},
	returns: svexReturn(),
	handler: async (ctx, args) => {
		const current = await ctx.db.get('products', args.id);
		if (!current) throw new ConvexError('Product not found');

		return await svexValid(
			ctx,
			productSchema,
			args,
			{ keepExisting: current.imageIds },
			async (data) => {
				await ctx.db.patch('products', args.id, {
					name: data.name,
					price: data.price,
					imageIds: data.imageIds?.length ? data.imageIds : undefined
				});
				return svexMsg('success', 'Product updated');
			}
		);
	}
});
```

> **Realtime edits on the client:** pass `initial: () => prodQuery.data` and `extra: () => ({ id })`. If someone else updates the same record while you are typing, `svexvalid` **never overwrites your draft** and sets `f.hasServerUpdate` along with `f.syncServerData()`.
> **Partial patch mutations with optional files:** pass `keepExistingMode: 'preserve-when-omitted'` so updating unrelated text fields without re-sending the file field preserves `keepExisting` instead of deleting it.

### 2. Multi-step wizards & `SvexFormError`

Validate individual steps with `await f.validate([...step1Fields])` and inspect `err.type === 'validation'` inside `onError` to automatically navigate back if server validation rejects an earlier step:

```ts
onError: (err) => {
	if (err.type === 'validation' && err.issues.some((i) => i.path === 'email')) {
		step = 1;
	}
};
```

### 3. Forms inside lists (`{#each}`) with `.for(key)` and action buttons with `svexMutation`

When rendering a 20-row table where each row has its own inline edit form and Delete button (so row 1's `pending` state and errors never leak into row 2):

```html
<script lang="ts">
	import { svexMutation, svexValid } from 'svexvalid';
	import { api } from '../../convex/_generated/api.js';
	import { taskSchema } from '../../convex/validators/tasks.js';

	let { tasks } = $props();

	// Created ONCE outside the {#each}
	const edit = svexValid(taskSchema, api.tasks.edit);
	const remove = svexMutation(api.tasks.remove);
</script>

{#each tasks as item (item._id)}
	{@const row = edit.for(item._id, {
		initial: () => ({ title: item.title, hours: item.hours, priority: item.priority }),
		extra: { id: item._id }
	})}
	{@const del = remove.for(item._id)}

	<form {...row.form}>
		<input {...row.field('title')} type="text" />
		<button type="submit" disabled={row.pending}>Save</button>
		<button type="button" disabled={del.pending} onclick={() => del.run({ id: item._id })}>
			Delete
		</button>
	</form>
{/each}
```

### 4. Async per-field validation (`fieldValidators`, e.g. checking username/slug availability)

```ts
const f = svexValid(profileSchema, api.profiles.create, {
	debounceByField: { slug: 250 },
	fieldValidators: {
		// If the user keeps typing, svexvalid automatically aborts the previous request via `signal`
		slug: async (value, { signal }) => {
			if (!value) return null;
			const available = await checkSlug(value, signal);
			return available ? null : 'That username is already taken';
		}
	}
});
```

---

## Validation modes (`validateOn`)

| Mode                 | When it validates                                                                                                                              |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| `'auto'` _(default)_ | Quiet while typing for the first time; validates on `blur` if modified, then switches to live validation and clears errors immediately on fix. |
| `'live'`             | Validates live from the very first keystroke (debounced for new errors, instant clearing on fix).                                              |
| `'blur'`             | Validates only on blur, clearing immediately as soon as you fix an invalid field.                                                              |
| `'submit'`           | Stays silent while typing; validates only on submit or when calling `f.validate()`.                                                            |
| `'eager'`            | Validates immediately on mount and again after `f.reset()`.                                                                                    |

> You can also switch modes dynamically via a getter: `validateOn: () => currentMode`. File inputs (`<input type="file">`) always validate immediately.

---

## Built-in security (in plain English)

1. **Allow any file format you need (PDF, Excel `.xlsx`, Word, JSON, CSV, ZIP, images, etc.):**
   `svexvalid` **never bans** Excel, JSON, PDF, or other formats when you allow them in your Valibot/Zod schema. What it blocks automatically is **file spoofing**: for example, if your form only accepts `image/png` and an attacker renames an HTML or SVG file containing `<script>` to `photo.png`, the server inspects the real binary signature (first 4 KB) and rejects it.
2. **Protection against hidden malicious text (automatic sanitization):**
   Before saving any string, `svexvalid` strips dangerous invisible characters normal users never type (such as null bytes `\u0000` or Unicode BiDi overrides used to disguise `virus.exe` as `invoice.pdf`) and blocks prototype-pollution keys like `__proto__`, `constructor`, and `prototype`.
3. **Optional integrity verification (`computeFileSha256` + `expectedSha256`):**
   For sensitive documents (contracts, invoices, KYC), you can hash the file in the browser with `computeFileSha256(file)` and pass it in `expectedSha256`; the server checks in constant time that the blob stored in Convex is byte-for-byte identical.
4. **Safe browser downloads (`svexFileResponseHeaders`):**
   When serving files through a Convex `httpAction`, `svexFileResponseHeaders(...)` sets hardened headers (`X-Content-Type-Options: nosniff`, `CSP sandbox`, forced attachment download for risky web formats, and sanitized filenames) so browsers never execute hidden scripts on your origin.

---

## AI / LLM Guide (`LLMS.md`)

The package ships with [`LLMS.md`](./LLMS.md) (available after install at `node_modules/svexvalid/LLMS.md`), a self-contained reference designed to be handed directly to AI coding assistants (Claude, Gemini, ChatGPT, Cursor, Codex, etc.) so they implement `svexvalid` accurately on the first try.

## License

[MIT](./LICENSE)
