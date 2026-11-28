import { getCookie } from 'hono/cookie';
import { findSession } from '../models/sessions.js';
import { findUserById } from '../models/users.js';
import { fail } from './validate.js';

export const SESSION_COOKIE = 'sid';

// Middleware: sets c.get('user') and c.get('sessionId') (or null) from the sid cookie
export async function loadUser(c, next) {
	const sessionId = getCookie(c, SESSION_COOKIE);
	const session = await findSession(sessionId);
	const user = session ? await findUserById(session.userId) : null;
	c.set('sessionId', session ? session._id : null);
	c.set('user', user);
	await next();
}

export function requireUser(c) {
	const user = c.get('user');
	if (!user) fail(401, 'You need to log in');
	return user;
}
