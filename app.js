import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import { loadUser } from './lib/auth.js';
import { auth } from './routes/auth.js';
import { games } from './routes/games.js';

export const app = new Hono();

if (process.env.NODE_ENV !== 'test') app.use(logger());
app.use(secureHeaders());
app.use('/api/*', loadUser);

app.get('/', function (c) {
	return c.json({ name: 'jason-te-arcade-api', endpoints: 'See README.md' }, 200);
});

app.route('/api/auth', auth);
app.route('/api/games', games);

app.notFound(function (c) {
	return c.json({ error: 'Not found' }, 404);
});

app.onError(function (err, c) {
	if (err instanceof HTTPException) {
		return c.json({ error: err.message || 'Request failed' }, err.status);
	}
	if (err?.code === 11000) {
		return c.json({ error: 'That already exists' }, 409);
	}
	console.error(err);
	return c.json({ error: 'Internal server error' }, 500);
});
