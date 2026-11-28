import { sessions } from '../db.js';

export const SESSION_DAYS = 7;

export async function createSession(userId) {
	const sessionId = crypto.randomUUID();
	const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
	await sessions.insertOne({ _id: sessionId, userId, expiresAt, createdAt: new Date() });
	return { sessionId, expiresAt };
}

// expired sessions don't count
export async function findSession(sessionId) {
	if (typeof sessionId !== 'string' || sessionId === '') return null;
	return await sessions.findOne({ _id: sessionId, expiresAt: { $gt: new Date() } });
}

export async function deleteSession(sessionId) {
	const result = await sessions.deleteOne({ _id: sessionId });
	return result.deletedCount === 1;
}
