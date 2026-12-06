import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LayoutServerLoad } from './$types.js';

function readEnvValue(key: string): string {
	const direct = process.env[key];
	if (direct && direct.trim().length > 0) {
		return direct.trim();
	}
	const envPath = join(process.cwd(), '.env.local');
	if (!existsSync(envPath)) return '';
	for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
		const trimmed = line.trim();
		if (trimmed.startsWith(`${key}=`)) {
			return trimmed.slice(key.length + 1).trim();
		}
	}
	return '';
}

export const load: LayoutServerLoad = () => {
	return {
		convexUrl: readEnvValue('PUBLIC_CONVEX_URL'),
		convexSiteUrl: readEnvValue('PUBLIC_CONVEX_SITE_URL')
	};
};
