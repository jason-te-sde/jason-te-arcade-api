import { MongoClient } from 'mongodb';

if (!process.env.MONGODB_URI) {
	throw new Error('MONGODB_URI is not set (see .env.example)');
}

export const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();

export const db = client.db(process.env.MONGODB_DB || 'arcade');

export const users = db.collection('users');
export const sessions = db.collection('sessions');
export const games = db.collection('games');

await users.createIndex({ email: 1 }, { unique: true });
// delete sessions once they expire
await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
await games.createIndex({ 'players.userId': 1, updatedAt: -1 });
await games.createIndex({ status: 1, updatedAt: -1 });
