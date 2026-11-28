import { getConnInfo } from '@hono/node-server/conninfo';
import { fail } from './validate.js';

const WINDOW_MS = 60 * 1000;
const MAX_ATTEMPTS = Number(process.env.AUTH_RATE_LIMIT) || 20;

const attempts = new Map();

// Requests come from the SvelteKit server, which passes the visitor's IP in X-Forwarded-For
function clientAddress(c) {
	const forwarded = c.req.header('x-forwarded-for');
	if (forwarded) return forwarded.split(',')[0].trim();
	try {
		return getConnInfo(c).remote.address ?? 'unknown';
	} catch {
		return 'unknown';
	}
}

// Max MAX_ATTEMPTS requests per IP per minute, then 429
export function rateLimit(name) {
	return async function (c, next) {
		const now = Date.now();
		const key = name + ':' + clientAddress(c);
		let entry = attempts.get(key);
		if (!entry || entry.resetAt <= now) {
			entry = { count: 0, resetAt: now + WINDOW_MS };
			attempts.set(key, entry);
		}
		entry.count++;
		if (entry.count > MAX_ATTEMPTS) {
			c.header('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
			fail(429, 'Too many attempts. Try again in a minute.');
		}
		await next();
	};
}

setInterval(function () {
	const now = Date.now();
	for (const [key, entry] of attempts) {
		if (entry.resetAt <= now) attempts.delete(key);
	}
}, WINDOW_MS).unref();
