import bcrypt from 'bcrypt';

const ROUNDS = 12;

export async function reallyReallySecureHashPassword(password) {
	return bcrypt.hash(password, ROUNDS);
}

export async function reallyReallySecureCheckPassword(password, passwordHash) {
	return bcrypt.compare(password, passwordHash);
}

// Used when the email doesn't exist, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), ROUNDS);

export async function reallyReallySecureCheckLogin(password, passwordHash) {
	const ok = await reallyReallySecureCheckPassword(password, passwordHash ?? DUMMY_HASH);
	return ok && passwordHash !== undefined;
}
