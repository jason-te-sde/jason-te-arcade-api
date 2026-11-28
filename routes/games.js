import { Hono } from 'hono';
import { isValidShot } from '@jason-te-sde/arcade-core';
import { requireUser } from '../lib/auth.js';
import { fail, parseCoordinate, parseGameId, parseOpponent, readJsonObject } from '../lib/validate.js';
import {
	createGame,
	findGame,
	fireShot,
	joinGame,
	listGames,
	seatOf,
	toGameSummary,
	toGameView,
	toShotView
} from '../models/games.js';

export const games = new Hono();

// GET /api/games (works without login, mine is empty then)
games.get('/', async function (c) {
	const userId = c.get('user')?._id ?? null;
	const lists = await listGames(userId);
	return c.json(
		{
			waiting: lists.waiting.map((game) => toGameSummary(game, userId)),
			mine: lists.mine.map((game) => toGameSummary(game, userId)),
			finished: lists.finished.map((game) => toGameSummary(game, userId))
		},
		200
	);
});

// POST /api/games  { opponent?: 'human' | 'ai' }
games.post('/', async function (c) {
	const user = requireUser(c);
	const body = await readJsonObject(c, { optional: true });
	const opponent = parseOpponent(body.opponent);

	const game = await createGame(user, { vsAI: opponent === 'ai' });
	c.header('Location', `/api/games/${game._id}`);
	return c.json(toGameView(game, user._id), 201);
});

// GET /api/games/:id
games.get('/:id', async function (c) {
	const id = parseGameId(c.req.param('id'));
	const game = await findGame(id);
	if (!game) fail(404, 'Game not found');

	const user = c.get('user');
	if (game.status !== 'finished') {
		// logged out: only finished games
		if (!user) fail(401, 'Log in to view a game that is still being played');
		if (game.status === 'active' && seatOf(game, user._id) === -1) {
			fail(403, 'Only the two players can view a game in progress');
		}
	}
	return c.json(toGameView(game, user?._id ?? null), 200);
});

// POST /api/games/:id/players (join as second player)
games.post('/:id/players', async function (c) {
	const id = parseGameId(c.req.param('id'));
	const user = requireUser(c);
	const game = await findGame(id);
	if (!game) fail(404, 'Game not found');

	if (game.vsAI) fail(403, 'Nobody else can join a game against the AI');
	if (seatOf(game, user._id) !== -1) fail(409, 'You are already in this game');
	if (game.status !== 'waiting') fail(409, 'This game already has two players');
	if (!(await joinGame(game, user))) fail(409, 'Someone else joined this game first');

	const joined = await findGame(id);
	c.header('Location', `/api/games/${id}`);
	return c.json(toGameView(joined, user._id), 201);
});

// POST /api/games/:id/shots  { x, y }
games.post('/:id/shots', async function (c) {
	const id = parseGameId(c.req.param('id'));
	const user = requireUser(c);
	const body = await readJsonObject(c);
	const x = parseCoordinate(body.x, 'x');
	const y = parseCoordinate(body.y, 'y');

	const game = await findGame(id);
	if (!game) fail(404, 'Game not found');

	const seat = seatOf(game, user._id);
	if (seat === -1) fail(403, 'Only the players in this game can fire');
	if (game.status === 'waiting') fail(409, 'Wait for an opponent to join first');
	if (game.status === 'finished') fail(409, 'This game is over');
	if (game.turn !== seat) fail(409, "It's not your turn");
	if (!isValidShot(game.boards[1 - seat], x, y)) fail(409, 'You already fired at that square');

	const shots = await fireShot(game, seat, x, y);
	if (!shots) fail(409, 'The game changed while you were firing. Refresh and try again.');

	const updated = await findGame(id);
	return c.json(
		{
			shot: toShotView(updated, shots[0]),
			reply: toShotView(updated, shots[1]),
			game: toGameView(updated, user._id)
		},
		201
	);
});
