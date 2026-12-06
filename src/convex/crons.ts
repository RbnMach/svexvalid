import { cronJobs } from 'convex/server';
import { internal } from './_generated/api.js';

const crons = cronJobs();

// Limpieza opcional cada 30 min: SOLO purga filas `pending` vencidas de `svex_upload_guard`
// (jamás toca archivos subidos directamente a `_storage` fuera de svexvalid).
crons.interval(
	'purgar uploads huerfanos svexvalid',
	{ minutes: 30 },
	internal.svex_upload_guard.purgarHuerfanos,
	{
		olderThanMs: 30 * 60 * 1000,
		batchSize: 50
	}
);

export default crons;
