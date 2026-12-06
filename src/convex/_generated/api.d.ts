/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as crons from "../crons.js";
import type * as http from "../http.js";
import type * as svex_upload_guard from "../svex_upload_guard.js";
import type * as test_medios from "../test_medios.js";
import type * as test_notas from "../test_notas.js";
import type * as test_perfiles from "../test_perfiles.js";
import type * as test_productos from "../test_productos.js";
import type * as test_seed from "../test_seed.js";
import type * as test_tareas from "../test_tareas.js";
import type * as validators_index from "../validators/index.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  crons: typeof crons;
  http: typeof http;
  svex_upload_guard: typeof svex_upload_guard;
  test_medios: typeof test_medios;
  test_notas: typeof test_notas;
  test_perfiles: typeof test_perfiles;
  test_productos: typeof test_productos;
  test_seed: typeof test_seed;
  test_tareas: typeof test_tareas;
  "validators/index": typeof validators_index;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
