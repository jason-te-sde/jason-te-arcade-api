import { Hono } from 'hono';
import { requireUser } from '../lib/auth.js';
import { rateLimit } from '../lib/rateLimit.js';
import { reallyReallySecureCheckLogin, reallyReallySecureHashPassword } from '../lib/security.js';
import {
	fail,
	parseEmail,
	parseNewPassword,
	parsePassword,
	parseUsername,
	readJsonObject
} from '../lib/validate.js';
import { createSession, deleteSession } from '../models/sessions.js';
import { createUser, findUserById, findUserForLogin, toUserView } from '../models/users.js';

export const auth = new Hono();

// POST /api/auth/signup  { email, password, username? }
auth.post('/signup', rateLimit('signup'), async function (c) {
	const body = await readJsonObject(c);
	const email = parseEmail(body.email);
	const password = parseNewPassword(body.password);
	const username = parseUsername(body.username, email);

	const passwordHash = await reallyReallySecureHashPassword(password);
	let id;
	try {
		id = await createUser({ email, username, passwordHash });
	} catch (err) {
		if (err?.code === 11000) fail(409, 'An account with that email already exists');
		throw err;
	}

	const user = await findUserById(id);
	c.header('Location', '/api/auth/me');
	return c.json({ user: toUserView(user) }, 201);
});

// POST /api/auth/login  { email, password }
auth.post('/login', rateLimit('login'), async function (c) {
	const body = await readJsonObject(c);
	const email = parseEmail(body.email);
	const password = parsePassword(body.password);

	const user = await findUserForLogin(email);
	// same message for wrong email and wrong password
	const ok = await reallyReallySecureCheckLogin(password, user?.passwordHash);
	if (!ok) fail(401, 'Invalid email or password');

	const { sessionId, expiresAt } = await createSession(user._id);
	return c.json({ sessionId, expiresAt, user: toUserView(user) }, 200);
});

// POST /api/auth/logout
auth.post('/logout', async function (c) {
	const sessionId = c.get('sessionId');
	if (!sessionId) fail(401, 'You are not logged in');
	await deleteSession(sessionId);
	return c.json({ ok: true }, 200);
});

// GET /api/auth/me
auth.get('/me', function (c) {
	const user = requireUser(c);
	return c.json(toUserView(user), 200);
});
