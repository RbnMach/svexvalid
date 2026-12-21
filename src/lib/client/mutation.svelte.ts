import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { isSvexMessage, isSvexValidationError } from '../shared/protocol.js';
import { DEFAULT_MAX_ISSUES, extractStandardIssues } from '../shared/standard.js';
import {
	createConvexClientResolver,
	getSvexValidConfig,
	parseServerError
} from './config.svelte.js';
import type {
	SvexClientMessage,
	SvexFormError,
	SvexMutationController,
	SvexMutationOptions
} from './types.js';

function createMutationInstance<Mutation extends FunctionReference<'mutation'>>(
	mutationRef: Mutation,
	getClient: () => ReturnType<ReturnType<typeof createConvexClientResolver>>,
	options?: SvexMutationOptions<Mutation>
): SvexMutationController<Mutation> {
	let pending = $state(false);
	let error = $state<string | null>(null);
	let result = $state<Awaited<FunctionReturnType<Mutation>> | undefined>(undefined);
	let message = $state<SvexClientMessage | null>(null);
	let runSeq = 0;

	// Map plano NO reactivo para evitar state_unsafe_mutation al invocar .for() en {@const}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const scoped = new Map<string, SvexMutationController<Mutation>>();

	function emitMessage(msg: SvexClientMessage): void {
		message = msg;
		const globalCfg = getSvexValidConfig();
		options?.onMessage?.(msg);
		globalCfg.onMessage?.(msg);
	}

	function emitError(formErr: SvexFormError): void {
		const globalCfg = getSvexValidConfig();
		options?.onError?.(formErr);
		globalCfg.onError?.(formErr);
	}

	async function run(
		args: FunctionArgs<Mutation>
	): Promise<Awaited<FunctionReturnType<Mutation>> | undefined> {
		// Guardia contra doble clic / envío concurrente
		if (pending) {
			return undefined;
		}

		const mySeq = ++runSeq;
		pending = true;
		error = null;
		message = null;

		try {
			let payloadArgs: FunctionArgs<Mutation> = args;
			if (options?.schema) {
				const validation = await options.schema['~standard'].validate(args);
				if (mySeq !== runSeq) return undefined;
				if (validation.issues) {
					const issues = extractStandardIssues(validation.issues);
					const firstMsg = issues[0]?.message ?? 'Error de validación';
					error = firstMsg;
					emitError({
						type: 'validation',
						source: 'client',
						issues,
						message: firstMsg
					});
					return undefined;
				}
				payloadArgs = validation.value;
			}

			const client = getClient();
			const mutationOpts = options?.optimistic
				? {
						optimisticUpdate: (
							localStore: Parameters<NonNullable<typeof options.optimistic>>[0]
						) => {
							options.optimistic?.(localStore, payloadArgs);
						}
					}
				: undefined;

			const rawRes: unknown = await client.mutation(mutationRef, payloadArgs, mutationOpts);
			if (mySeq !== runSeq) return undefined;

			// Si la mutation retornó { __svex: 'validation', issues } (sin throw)
			if (isSvexValidationError(rawRes)) {
				const cappedIssues = rawRes.issues.slice(0, DEFAULT_MAX_ISSUES);
				const firstMsg = cappedIssues[0]?.message ?? 'Error de validación';
				error = firstMsg;
				emitError({
					type: 'validation',
					source: 'server',
					issues: cappedIssues,
					message: firstMsg
				});
				return undefined;
			}

			const typedRes = rawRes as Awaited<FunctionReturnType<Mutation>>;
			result = typedRes;

			if (isSvexMessage(rawRes)) {
				emitMessage({
					type: rawRes.type,
					text: rawRes.text,
					data: rawRes.data,
					meta: rawRes.meta
				});
			}

			try {
				options?.onSuccess?.(typedRes);
				await getSvexValidConfig().onSuccess?.(typedRes);
			} catch {
				// La mutation en Convex ya confirmó; no disfrazar un error de UI en onSuccess como fallo de servidor
			}
			return typedRes;
		} catch (err) {
			if (mySeq !== runSeq) return undefined;
			const parsed = parseServerError(err, getSvexValidConfig());
			if (parsed.kind === 'validation') {
				const cappedIssues = parsed.payload.issues.slice(0, DEFAULT_MAX_ISSUES);
				const firstMsg = cappedIssues[0]?.message ?? 'Error de validación';
				error = firstMsg;
				emitError({
					type: 'validation',
					source: 'server',
					issues: cappedIssues,
					message: firstMsg
				});
			} else if (parsed.kind === 'message') {
				error = parsed.message.text;
				emitMessage(parsed.message);
				emitError({
					type: 'server',
					message: parsed.message.text,
					data: parsed.message.data,
					raw: err
				});
			} else {
				error = parsed.message.text;
				emitMessage(parsed.message);
				emitError({
					type: 'server',
					message: parsed.message.text,
					data: parsed.data,
					raw: parsed.raw
				});
			}
			return undefined;
		} finally {
			if (mySeq === runSeq) {
				pending = false;
			}
		}
	}

	function forKey(key: string | number): SvexMutationController<Mutation> {
		const strKey = String(key);
		let existing = scoped.get(strKey);
		if (!existing) {
			existing = createMutationInstance(mutationRef, getClient, options);
			scoped.set(strKey, existing);
		}
		return existing;
	}

	function reset(): void {
		runSeq++;
		pending = false;
		error = null;
		result = undefined;
		message = null;
	}

	return {
		get pending() {
			return pending;
		},
		get error() {
			return error;
		},
		get result() {
			return result;
		},
		get message() {
			return message;
		},
		run,
		for: forKey,
		reset
	};
}

/**
 * Primitiva para acciones/botones fuera de `<form>` (Eliminar, toggles, menús):
 * incluye protección contra doble clic, `pending`, integración con `svexMsg`/`ConvexError` y `.for(key)`.
 */
export function svexMutation<Mutation extends FunctionReference<'mutation'>>(
	mutationRef: Mutation,
	options?: SvexMutationOptions<Mutation>
): SvexMutationController<Mutation> {
	const getClient = createConvexClientResolver(options?.client);
	return createMutationInstance(mutationRef, getClient, options);
}
