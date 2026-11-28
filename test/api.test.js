// Needs a local MongoDB running (e.g. docker run -d -p 27017:27017 mongo:7). Uses a separate test database.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { shipSquares } from '@jason-te-sde/arcade-core';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017';
process.env.MONGODB_DB = 'arcade_api_test';
process.env.AUTH_RATE_LIMIT = '5';

const { app } = await import('../app.js');
const { client, db } = await import('../db.js');

let ipCounter = 0;

// each call gets a different IP unless one is passed (so the rate limit doesn't kick in)
async function call(method, path, { body, sid, raw, ip } = {}) {
	const headers = { 'x-forwarded-for': ip ?? `10.0.${Math.floor(ipCounter / 250)}.${ipCounter++ % 250}` };
	if (sid) headers.cookie = `sid=${sid}`;
	let payload;
	if (raw !== undefined) {
		payload = raw;
		headers['content-type'] = 'application/json';
	} else if (body !== undefined) {
		payload = JSON.stringify(body);
		headers['content-type'] = 'application/json';
	}
	const res = await app.request(path, { method, headers, body: payload });
	const text = await res.text();
	return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
}

async function signupAndLogin(email, username) {
	const password = 'correct horse battery';
	const signup = await call('POST', '/api/auth/signup', { body: { email, password, username } });
	assert.equal(signup.status, 201, signup.text);
	const login = await call('POST', '/api/auth/login', { body: { email, password } });
	assert.equal(login.status, 200, login.text);
	return { sid: login.json.sessionId, user: login.json.user };
}

before(async () => {
	await db.dropDatabase();
	await db.collection('users').createIndex({ email: 1 }, { unique: true });
});

after(async () => {
	await db.dropDatabase();
	await client.close();
});

describe('accounts and authentication', () => {
	test('signup creates an account (201) and never returns the hash', async () => {
		const res = await call('POST', '/api/auth/signup', {
			body: { email: '  Sam@Example.com ', password: 'password123', username: 'sam' }
		});
		assert.equal(res.status, 201);
		assert.equal(res.json.user.email, 'sam@example.com');
		assert.equal(res.json.user.username, 'sam');
		assert.ok(!res.text.includes('password'));
	});

	test('the password is stored as a bcrypt hash', async () => {
		const user = await db.collection('users').findOne({ email: 'sam@example.com' });
		assert.match(user.passwordHash, /^\$2b\$12\$/);
		assert.equal(user.password, undefined);
		assert.ok(!JSON.stringify(user).includes('password123'));
	});

	test('the email is unique (409), whatever its case', async () => {
		const res = await call('POST', '/api/auth/signup', {
			body: { email: 'SAM@example.com', password: 'password456' }
		});
		assert.equal(res.status, 409);
		assert.match(res.json.error, /already exists/);
	});

	test('a username is made from the email when none is given', async () => {
		const res = await call('POST', '/api/auth/signup', {
			body: { email: 'pat.lee@example.com', password: 'password123' }
		});
		assert.equal(res.status, 201);
		assert.equal(res.json.user.username, 'patlee');
	});

	test('signup validates its input (400)', async () => {
		const cases = [
			{ email: 'not-an-email', password: 'password123' },
			{ email: 'a@b.co', password: 'short' },
			{ email: { $ne: null }, password: 'password123' },
			{ email: 'a@b.co', password: 12345678 },
			{ email: 'a@b.co', password: 'password123', username: 'x' },
			{ email: 'a@b.co', password: 'x'.repeat(73) }
		];
		for (const body of cases) {
			const res = await call('POST', '/api/auth/signup', { body });
			assert.equal(res.status, 400, JSON.stringify(body));
			assert.equal(typeof res.json.error, 'string');
		}
		assert.equal((await call('POST', '/api/auth/signup', { raw: '{"email": ' })).status, 400);
		assert.equal((await call('POST', '/api/auth/signup', { raw: '[]' })).status, 400);
		assert.equal((await call('POST', '/api/auth/signup')).status, 400);
	});

	test('login checks the password with one message for every failure (401)', async () => {
		const wrong = await call('POST', '/api/auth/login', {
			body: { email: 'sam@example.com', password: 'wrong-password' }
		});
		const unknown = await call('POST', '/api/auth/login', {
			body: { email: 'nobody@example.com', password: 'password123' }
		});
		assert.equal(wrong.status, 401);
		assert.equal(unknown.status, 401);
		assert.equal(wrong.json.error, unknown.json.error);
	});

	test('login rejects operators where a string belongs (400)', async () => {
		const res = await call('POST', '/api/auth/login', {
			body: { email: { $ne: null }, password: 'password123' }
		});
		assert.equal(res.status, 400);
	});

	test('login starts a session, me returns the user, logout ends it', async () => {
		const login = await call('POST', '/api/auth/login', {
			body: { email: 'SAM@example.com', password: 'password123' }
		});
		assert.equal(login.status, 200);
		const sid = login.json.sessionId;
		assert.match(sid, /^[0-9a-f-]{36}$/);
		assert.equal(await db.collection('sessions').countDocuments({ _id: sid }), 1);

		const me = await call('GET', '/api/auth/me', { sid });
		assert.equal(me.status, 200);
		assert.equal(me.json.email, 'sam@example.com');
		assert.ok(!me.text.includes('passwordHash'));

		const logout = await call('POST', '/api/auth/logout', { sid });
		assert.equal(logout.status, 200);
		assert.equal(await db.collection('sessions').countDocuments({ _id: sid }), 0);

		assert.equal((await call('GET', '/api/auth/me', { sid })).status, 401);
		assert.equal((await call('POST', '/api/auth/logout', { sid })).status, 401);
	});

	test('me without a session, or with a made-up one, is 401', async () => {
		assert.equal((await call('GET', '/api/auth/me')).status, 401);
		assert.equal((await call('GET', '/api/auth/me', { sid: 'made-up' })).status, 401);
	});

	test('an expired session counts as no session', async () => {
		const { sid } = await signupAndLogin('old@example.com', 'old');
		await db.collection('sessions').updateOne({ _id: sid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
		assert.equal((await call('GET', '/api/auth/me', { sid })).status, 401);
	});

	test('login is rate limited per address (429)', async () => {
		const ip = '203.0.113.9';
		let res;
		for (let i = 0; i < 6; i++) {
			res = await call('POST', '/api/auth/login', { ip, body: { email: 'x@y.co', password: 'nope' } });
		}
		assert.equal(res.status, 429);
		assert.ok(Number(res.headers.get('retry-after')) > 0);
	});
});

describe('games', () => {
	let alice;
	let bob;
	let carol;
	let gameId;

	before(async () => {
		alice = await signupAndLogin('alice@example.com', 'alice');
		bob = await signupAndLogin('bob@example.com', 'bob');
		carol = await signupAndLogin('carol@example.com', 'carol');
	});

	test('the lobby works without a login (200)', async () => {
		const res = await call('GET', '/api/games');
		assert.equal(res.status, 200);
		assert.deepEqual(Object.keys(res.json).sort(), ['finished', 'mine', 'waiting']);
		assert.deepEqual(res.json.mine, []);
	});

	test('creating a game needs a login (401)', async () => {
		assert.equal((await call('POST', '/api/games')).status, 401);
	});

	test('creating a game places both fleets (201)', async () => {
		const res = await call('POST', '/api/games', { sid: alice.sid });
		assert.equal(res.status, 201);
		assert.equal(res.headers.get('location'), `/api/games/${res.json.id}`);
		assert.equal(res.json.status, 'waiting');
		assert.equal(res.json.yourSeat, 0);
		assert.equal(res.json.boards[0].ships.length, 5);
		assert.equal(res.json.boards[1], null);
		gameId = res.json.id;

		const stored = await db.collection('games').findOne({});
		assert.equal(stored.boards.length, 2);
		assert.equal(stored.boards[1].ships.length, 5);
	});

	test('creating a game validates its body (400)', async () => {
		const res = await call('POST', '/api/games', { sid: alice.sid, body: { opponent: 'robot' } });
		assert.equal(res.status, 400);
	});

	test('a bad id is 400 and an unknown game is 404', async () => {
		assert.equal((await call('GET', '/api/games/banana', { sid: alice.sid })).status, 400);
		assert.equal((await call('GET', '/api/games/000000000000000000000000', { sid: alice.sid })).status, 404);
	});

	test('logged-out visitors cannot view an unfinished game (401)', async () => {
		assert.equal((await call('GET', `/api/games/${gameId}`)).status, 401);
	});

	test('another player sees a waiting game they can join, but no boards', async () => {
		const res = await call('GET', `/api/games/${gameId}`, { sid: bob.sid });
		assert.equal(res.status, 200);
		assert.equal(res.json.canJoin, true);
		assert.deepEqual(res.json.boards, [null, null]);
	});

	test('the lobby lists the waiting game for others and as mine for alice', async () => {
		const forBob = await call('GET', '/api/games', { sid: bob.sid });
		assert.ok(forBob.json.waiting.some((game) => game.id === gameId));
		const forAlice = await call('GET', '/api/games', { sid: alice.sid });
		assert.ok(forAlice.json.mine.some((game) => game.id === gameId));
		assert.ok(!forAlice.json.waiting.some((game) => game.id === gameId));
		assert.ok(!forAlice.text.includes('"ships"'));
	});

	test('nobody can fire before a second player joins (409)', async () => {
		const res = await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, body: { x: 0, y: 0 } });
		assert.equal(res.status, 409);
	});

	test('joining: not your own game (409), needs a login (401), then 201', async () => {
		assert.equal((await call('POST', `/api/games/${gameId}/players`, { sid: alice.sid })).status, 409);
		assert.equal((await call('POST', `/api/games/${gameId}/players`)).status, 401);

		const res = await call('POST', `/api/games/${gameId}/players`, { sid: bob.sid });
		assert.equal(res.status, 201);
		assert.equal(res.json.status, 'active');
		assert.equal(res.json.yourSeat, 1);
		assert.equal(res.json.turn, 'alice');
	});

	test('a full game cannot be joined (409)', async () => {
		assert.equal((await call('POST', `/api/games/${gameId}/players`, { sid: carol.sid })).status, 409);
	});

	test('someone who is not playing cannot view (403) or fire (403)', async () => {
		assert.equal((await call('GET', `/api/games/${gameId}`, { sid: carol.sid })).status, 403);
		const shot = await call('POST', `/api/games/${gameId}/shots`, { sid: carol.sid, body: { x: 0, y: 0 } });
		assert.equal(shot.status, 403);
	});

	test("the opponent's ships are left out of the response", async () => {
		const stored = await db.collection('games').findOne({});
		const res = await call('GET', `/api/games/${gameId}`, { sid: alice.sid });
		assert.equal(res.status, 200);

		const [mine, theirs] = res.json.boards;
		assert.deepEqual(mine.ships, stored.boards[0].ships);
		for (const ship of theirs.ships) {
			assert.deepEqual(Object.keys(ship).sort(), ['length', 'name']);
		}
		for (const ship of stored.boards[1].ships) {
			assert.ok(!res.text.includes(JSON.stringify(ship)));
		}
	});

	test('shots are validated (400)', async () => {
		const bodies = [{ x: 10, y: 0 }, { x: -1, y: 0 }, { x: 1.5, y: 0 }, { x: '1', y: 0 }, { x: 1 }, {}];
		for (const body of bodies) {
			const res = await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, body });
			assert.equal(res.status, 400, JSON.stringify(body));
		}
		assert.equal((await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, raw: 'x=1' })).status, 400);
	});

	test('only the player whose turn it is may fire (409)', async () => {
		const res = await call('POST', `/api/games/${gameId}/shots`, { sid: bob.sid, body: { x: 0, y: 0 } });
		assert.equal(res.status, 409);
		assert.match(res.json.error, /not your turn/);
	});

	test('a shot is recorded as a hit or a miss and passes the turn (201)', async () => {
		const res = await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, body: { x: 4, y: 4 } });
		assert.equal(res.status, 201);
		assert.equal(res.json.shot.by, 'alice');
		assert.equal(typeof res.json.shot.hit, 'boolean');
		assert.equal(res.json.reply, null);
		assert.equal(res.json.game.yourTurn, false);
		assert.equal(res.json.game.turn, 'bob');
		assert.deepEqual(res.json.game.boards[1].shots, [{ x: 4, y: 4, hit: res.json.shot.hit }]);
	});

	test('firing at the same square twice is refused (409)', async () => {
		const bobShot = await call('POST', `/api/games/${gameId}/shots`, { sid: bob.sid, body: { x: 0, y: 0 } });
		assert.equal(bobShot.status, 201);
		const repeat = await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, body: { x: 4, y: 4 } });
		assert.equal(repeat.status, 409);
		assert.match(repeat.json.error, /already fired/);
	});

	test('a full game ends with a winner, then nobody can fire (409)', async () => {
		const stored = await db.collection('games').findOne({});
		const targets = stored.boards[1].ships.flatMap((ship) => shipSquares(ship));
		const bobMisses = [];
		for (let y = 0; y < 10; y++) {
			for (let x = 0; x < 10; x++) {
				const isShip = stored.boards[0].ships.some((ship) => shipSquares(ship).some((s) => s.x === x && s.y === y));
				if (!isShip && !(x === 0 && y === 0)) bobMisses.push({ x, y });
			}
		}

		let last;
		let sunkCount = 0;
		for (const target of targets) {
			if (stored.boards[1].shots.some((s) => s.x === target.x && s.y === target.y)) continue;
			last = await call('POST', `/api/games/${gameId}/shots`, { sid: alice.sid, body: target });
			assert.equal(last.status, 201, last.text);
			assert.equal(last.json.shot.hit, true);
			if (last.json.shot.sunk) sunkCount++;
			if (last.json.game.status === 'finished') break;
			const reply = await call('POST', `/api/games/${gameId}/shots`, { sid: bob.sid, body: bobMisses.shift() });
			assert.equal(reply.status, 201, reply.text);
		}

		assert.equal(last.json.game.status, 'finished');
		assert.equal(last.json.game.winner, 'alice');
		assert.equal(last.json.game.youWon, true);
		assert.ok(sunkCount >= 4);

		const bobView = await call('GET', `/api/games/${gameId}`, { sid: bob.sid });
		assert.equal(bobView.json.youWon, false);

		const late = await call('POST', `/api/games/${gameId}/shots`, { sid: bob.sid, body: bobMisses[0] });
		assert.equal(late.status, 409);
	});

	test('a finished game can be viewed by anyone, with both fleets revealed', async () => {
		const res = await call('GET', `/api/games/${gameId}`);
		assert.equal(res.status, 200);
		assert.equal(res.json.yourSeat, null);
		assert.equal(res.json.boards[0].ships.length, 5);
		assert.ok(res.json.boards[1].ships.every((ship) => Number.isInteger(ship.x)));

		const lobby = await call('GET', '/api/games');
		assert.ok(lobby.json.finished.some((game) => game.id === gameId && game.winner === 'alice'));
	});
});

describe('games against the AI', () => {
	let dana;
	let gameId;

	before(async () => {
		dana = await signupAndLogin('dana@example.com', 'dana');
	});

	test('challenging the AI creates a game that has already started (201)', async () => {
		const res = await call('POST', '/api/games', { sid: dana.sid, body: { opponent: 'ai' } });
		assert.equal(res.status, 201);
		assert.equal(res.json.vsAI, true);
		assert.equal(res.json.status, 'active');
		assert.equal(res.json.yourTurn, true);
		assert.equal(res.json.players[1].ai, true);
		assert.ok(res.json.boards[1].ships.every((ship) => ship.x === undefined));
		gameId = res.json.id;
	});

	test('no other player can join a game against the AI (403)', async () => {
		const erin = await signupAndLogin('erin@example.com', 'erin');
		assert.equal((await call('POST', `/api/games/${gameId}/players`, { sid: erin.sid })).status, 403);
	});

	test('the AI fires back straight away, from the server', async () => {
		const res = await call('POST', `/api/games/${gameId}/shots`, { sid: dana.sid, body: { x: 0, y: 0 } });
		assert.equal(res.status, 201);
		assert.equal(res.json.reply.by, 'Admiral Bot');
		assert.equal(res.json.game.yourTurn, true);
		assert.equal(res.json.game.boards[0].shots.length, 1);
	});

	test('a whole game against the AI finishes', async () => {
		let finished = false;
		for (let y = 0; y < 10 && !finished; y++) {
			for (let x = 0; x < 10 && !finished; x++) {
				if (x === 0 && y === 0) continue;
				const res = await call('POST', `/api/games/${gameId}/shots`, { sid: dana.sid, body: { x, y } });
				assert.equal(res.status, 201, res.text);
				finished = res.json.game.status === 'finished';
			}
		}
		assert.equal(finished, true);
		const stored = await db.collection('games').findOne({ _id: new (await import('mongodb')).ObjectId(gameId) });
		assert.equal(stored.status, 'finished');
	});
});

describe('errors', () => {
	test('unknown routes are 404 JSON', async () => {
		const res = await call('GET', '/api/nothing-here');
		assert.equal(res.status, 404);
		assert.deepEqual(res.json, { error: 'Not found' });
	});
});
