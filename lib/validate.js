import { HTTPException } from 'hono/http-exception';
import { ObjectId } from 'mongodb';
import { BOARD_SIZE } from '@jason-te-sde/arcade-core';

export function fail(status, message) {
	throw new HTTPException(status, { message });
}

// Reads the body as a JSON object. Bad JSON, arrays, strings etc. are a 400.
export async function readJsonObject(c, { optional = false } = {}) {
	const text = await c.req.text();
	if (text.trim() === '') {
		if (optional) return {};
		fail(400, 'Request body must be a JSON object');
	}

	let body;
	try {
		body = JSON.parse(text);
	} catch {
		fail(400, 'Request body is not valid JSON');
	}
	if (body === null || typeof body !== 'object' || Array.isArray(body)) {
		fail(400, 'Request body must be a JSON object');
	}
	return body;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;

export function parseEmail(value) {
	if (typeof value !== 'string') fail(400, 'email must be a string');
	const email = value.trim().toLowerCase();
	if (email.length > 254 || !EMAIL.test(email)) fail(400, 'email must be a valid email address');
	return email;
}

// bcrypt only uses the first 72 bytes, so longer passwords are rejected
export function parseNewPassword(value) {
	if (typeof value !== 'string') fail(400, 'password must be a string');
	if (value.length < 8) fail(400, 'password must be at least 8 characters');
	if (Buffer.byteLength(value) > 72) fail(400, 'password must be at most 72 bytes');
	return value;
}

export function parsePassword(value) {
	if (typeof value !== 'string' || value === '') fail(400, 'password must be a non-empty string');
	return value;
}

// username is optional; default to the part of the email before the @
export function parseUsername(value, email) {
	if (value === undefined || value === null || value === '') {
		const fromEmail = email.split('@')[0].replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
		return fromEmail.length >= 3 ? fromEmail : `player-${fromEmail}${Math.floor(Math.random() * 1000)}`;
	}
	if (typeof value !== 'string') fail(400, 'username must be a string');
	const username = value.trim();
	if (!USERNAME.test(username)) {
		fail(400, 'username must be 3 to 20 letters, numbers, dashes or underscores');
	}
	return username;
}

// check the format first, new ObjectId('abc') throws
export function parseGameId(value) {
	if (typeof value !== 'string' || !/^[0-9a-f]{24}$/i.test(value)) fail(400, 'Invalid game id');
	return new ObjectId(value);
}

export function parseCoordinate(value, name) {
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= BOARD_SIZE) {
		fail(400, `${name} must be a whole number from 0 to ${BOARD_SIZE - 1}`);
	}
	return value;
}

export function parseOpponent(value) {
	if (value === undefined) return 'human';
	if (value !== 'human' && value !== 'ai') fail(400, "opponent must be 'human' or 'ai'");
	return value;
}
