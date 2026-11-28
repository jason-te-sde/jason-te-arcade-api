import { users } from '../db.js';

const PUBLIC_FIELDS = { projection: { passwordHash: 0 } };

// throws a duplicate key error (code 11000) if the email is taken
export async function createUser({ email, username, passwordHash }) {
	const result = await users.insertOne({ email, username, passwordHash, createdAt: new Date() });
	return result.insertedId;
}

// includes the password hash, only for login
export async function findUserForLogin(email) {
	return await users.findOne({ email });
}

export async function findUserById(id) {
	return await users.findOne({ _id: id }, PUBLIC_FIELDS);
}

export function toUserView(user) {
	return {
		id: user._id.toString(),
		email: user.email,
		username: user.username,
		createdAt: user.createdAt
	};
}
