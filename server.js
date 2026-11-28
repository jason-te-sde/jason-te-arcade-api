import { serve } from '@hono/node-server';
import { app } from './app.js';

const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port }, function (info) {
	console.log(`Arcade API listening on http://localhost:${info.port}`);
});
