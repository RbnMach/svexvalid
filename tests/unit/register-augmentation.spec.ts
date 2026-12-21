import { existsSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function compileVirtualFiles(files: Record<string, string>, rootNames: string[]) {
	const cwd = process.cwd();
	const hasDist =
		existsSync(join(cwd, 'dist/index.d.ts')) && existsSync(join(cwd, 'dist/convex/index.d.ts'));

	const clientEntry = join(cwd, hasDist ? 'dist/index.d.ts' : 'src/lib/index.ts').replaceAll(
		'\\',
		'/'
	);
	const convexEntry = join(
		cwd,
		hasDist ? 'dist/convex/index.d.ts' : 'src/lib/convex/index.ts'
	).replaceAll('\\', '/');

	const virtualMap = new Map<string, string>();
	for (const [name, content] of Object.entries(files)) {
		virtualMap.set(join(cwd, name).replaceAll('\\', '/'), content);
	}

	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.NodeNext,
		moduleResolution: ts.ModuleResolutionKind.NodeNext,
		strict: true,
		skipLibCheck: true,
		noEmit: true,
		paths: {
			svexvalid: [clientEntry],
			'svexvalid/convex': [convexEntry]
		}
	};

	const host = ts.createCompilerHost(options);
	const origFileExists = host.fileExists.bind(host);
	const origReadFile = host.readFile.bind(host);
	const origGetSourceFile = host.getSourceFile.bind(host);

	host.fileExists = (fileName) => {
		const norm = fileName.replaceAll('\\', '/');
		return virtualMap.has(norm) || origFileExists(fileName);
	};
	host.readFile = (fileName) => {
		const norm = fileName.replaceAll('\\', '/');
		return virtualMap.get(norm) ?? origReadFile(fileName);
	};
	host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
		const norm = fileName.replaceAll('\\', '/');
		const virtual = virtualMap.get(norm);
		if (virtual !== undefined) {
			return ts.createSourceFile(fileName, virtual, languageVersion);
		}
		return origGetSourceFile(fileName, languageVersion, onError, shouldCreate);
	};

	const roots = rootNames.map((n) => join(cwd, n).replaceAll('\\', '/'));
	const program = ts.createProgram(roots, options, host);
	const diagnostics = ts.getPreEmitDiagnostics(program);
	return diagnostics.map((d) => ({
		code: d.code,
		message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
		file: d.file?.fileName
	}));
}

describe('SvexRegister Module Augmentation en "svexvalid" y "svexvalid/convex"', () => {
	it('permite aumentar SvexRegister desde "svexvalid" en proyectos cliente', () => {
		const diagsOk = compileVirtualFiles(
			{
				'virtual-client-aug.ts': `
					import { configureSvexValid, type SvexClientMessage, type SvexMessageType } from 'svexvalid';

					declare module 'svexvalid' {
						interface SvexRegister {
							messageType: 'success' | 'info' | 'warning' | 'error' | 'promo';
							messageMeta: { duration: number; badge?: string };
						}
					}

					const t: SvexMessageType = 'promo';
					configureSvexValid({
						serverErrorType: 'promo',
						onMessage(msg: SvexClientMessage) {
							const dur: number | undefined = msg.meta?.duration;
							void dur;
						}
					});
					void t;
				`
			},
			['virtual-client-aug.ts']
		);
		expect(diagsOk).toEqual([]);

		const diagsErr = compileVirtualFiles(
			{
				'virtual-client-aug-err.ts': `
					import type { SvexMessageType } from 'svexvalid';

					declare module 'svexvalid' {
						interface SvexRegister {
							messageType: 'success' | 'promo';
						}
					}

					const bad: SvexMessageType = 'unknown_type';
					void bad;
				`
			},
			['virtual-client-aug-err.ts']
		);
		expect(diagsErr.length).toBeGreaterThan(0);
	});

	it('permite aumentar SvexRegister desde "svexvalid/convex" y lo propaga automáticamente a "svexvalid"', () => {
		const diagsOk = compileVirtualFiles(
			{
				'virtual-fullstack-aug.ts': `
					import { svexMsg, type SvexMessageType as ServerMsgType } from 'svexvalid/convex';
					import {
						configureSvexValid,
						type SvexClientMessage,
						type SvexMessageType as ClientMsgType
					} from 'svexvalid';

					declare module 'svexvalid/convex' {
						interface SvexRegister {
							messageType: 'success' | 'info' | 'warning' | 'error' | 'audit';
							messageMeta: { actor: string };
						}
					}

					const s: ServerMsgType = 'audit';
					const c: ClientMsgType = 'audit';
					const payload = svexMsg({ type: 'audit', text: 'OK', meta: { actor: 'admin' } });
					configureSvexValid({
						onMessage(msg: SvexClientMessage) {
							const actor: string | undefined = msg.meta?.actor;
							void actor;
						}
					});
					void s;
					void c;
					void payload;
				`
			},
			['virtual-fullstack-aug.ts']
		);
		expect(diagsOk).toEqual([]);
	});

	it('compila "svexvalid/convex" de forma aislada sin arrastrar tipos de Svelte ni DOM', () => {
		const diagsConvexOnly = compileVirtualFiles(
			{
				'virtual-convex-only.ts': `
					import { svexMsg, svexPurgeOrphansReturn, svexValid } from 'svexvalid/convex';
					void svexMsg;
					void svexPurgeOrphansReturn;
					void svexValid;
				`
			},
			['virtual-convex-only.ts']
		);
		expect(diagsConvexOnly).toEqual([]);
	});
});
