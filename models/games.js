import {
	createRandomBoard,
	hideShips,
	isGameComplete,
	isSunk,
	shipAt,
	updateBoard
} from '@jason-te-sde/arcade-core';
import { games } from '../db.js';
import { AI_USERNAME, chooseAiShot } from '../lib/ai.js';

// Game document:
// {
//   status: 'waiting' | 'active' | 'finished', vsAI,
//   players: [{ userId, username }, ...],   (the AI is { userId: null, username, ai: true })
//   boards: [board, board],                  boards[i] = player i's ships + shots fired at them
//   turn: 0 | 1, winner: 0 | 1 | null,
//   lastShot, shotCount, version, createdAt, updatedAt, finishedAt
// }

const WITHOUT_BOARDS = { projection: { boards: 0 } };

export function seatOf(game, userId) {
	if (!userId) return -1;
	return game.players.findIndex((player) => player.userId?.equals(userId));
}

export async function createGame(user, { vsAI }) {
	const now = new Date();
	const players = [{ userId: user._id, username: user.username }];
	if (vsAI) players.push({ userId: null, username: AI_USERNAME, ai: true });

	const game = {
		status: vsAI ? 'active' : 'waiting',
		vsAI,
		players,
		boards: [createRandomBoard(), createRandomBoard()],
		turn: 0,
		winner: null,
		lastShot: null,
		shotCount: 0,
		version: 0,
		createdAt: now,
		updatedAt: now,
		finishedAt: null
	};
	const result = await games.insertOne(game);
	return { ...game, _id: result.insertedId };
}

export async function findGame(id) {
	return await games.findOne({ _id: id });
}

export async function listGames(userId) {
	const notMine = userId ? { 'players.userId': { $ne: userId } } : {};

	const [waiting, mine, finished] = await Promise.all([
		games
			.find({ status: 'waiting', ...notMine }, WITHOUT_BOARDS)
			.sort({ createdAt: -1 })
			.limit(50)
			.toArray(),
		userId
			? games.find({ 'players.userId': userId }, WITHOUT_BOARDS).sort({ updatedAt: -1 }).limit(50).toArray()
			: [],
		games
			.find({ status: 'finished', ...notMine }, WITHOUT_BOARDS)
			.sort({ finishedAt: -1 })
			.limit(10)
			.toArray()
	]);

	return { waiting, mine, finished };
}

// returns false if the game changed first (e.g. two people joined at once)
export async function joinGame(game, user) {
	const result = await games.updateOne(
		{ _id: game._id, status: 'waiting', version: game.version },
		{
			$push: { players: { userId: user._id, username: user.username } },
			$set: { status: 'active', turn: 0, updatedAt: new Date() },
			$inc: { version: 1 }
		}
	);
	return result.modifiedCount === 1;
}

// Fires the shot, and in an AI game the AI fires back. The route already checked
// the turn and the square. Returns the shots, or null if the game changed first.
export async function fireShot(game, seat, x, y) {
	const boards = [...game.boards];
	const shots = [];
	let { turn, status, winner } = game;

	function fire(shooter, fx, fy) {
		const target = 1 - shooter;
		boards[target] = updateBoard(boards[target], fx, fy);
		const ship = shipAt(boards[target], fx, fy);
		shots.push({
			seat: shooter,
			x: fx,
			y: fy,
			hit: ship !== undefined,
			sunk: ship && isSunk(boards[target], ship) ? ship.name : null,
			at: new Date()
		});
		if (isGameComplete(boards[target])) {
			status = 'finished';
			winner = shooter;
		} else {
			turn = target;
		}
	}

	fire(seat, x, y);
	if (game.vsAI && status === 'active') {
		const reply = chooseAiShot(boards[seat]);
		fire(1 - seat, reply.x, reply.y);
	}

	const now = new Date();
	const result = await games.updateOne(
		{ _id: game._id, version: game.version },
		{
			$set: {
				boards,
				turn,
				status,
				winner,
				lastShot: shots.at(-1),
				updatedAt: now,
				...(status === 'finished' ? { finishedAt: now } : {})
			},
			$inc: { version: 1, shotCount: shots.length }
		}
	);
	return result.modifiedCount === 1 ? shots : null;
}

// ----- responses -----
// Fields are copied one by one so nothing hidden gets sent by accident.

function playerName(game, seat) {
	return game.players[seat]?.username ?? null;
}

export function toShotView(game, shot) {
	if (!shot) return null;
	return {
		seat: shot.seat,
		by: playerName(game, shot.seat),
		x: shot.x,
		y: shot.y,
		hit: shot.hit,
		sunk: shot.sunk
	};
}

function copyBoard(board) {
	return {
		size: board.size,
		ships: board.ships.map((ship) => ({ ...ship })),
		shots: board.shots.map((shot) => ({ x: shot.x, y: shot.y, hit: shot.hit }))
	};
}

// own board: everything. opponent's board during the game: hideShips (no
// positions for ships still afloat). finished game: everything. otherwise null.
function boardFor(game, seat, viewerSeat) {
	const board = game.boards[seat];
	if (!game.players[seat] || !board) return null;
	if (game.status === 'finished' || seat === viewerSeat) return copyBoard(board);
	if (viewerSeat !== -1 && game.status === 'active') return hideShips(board);
	return null;
}

export function toGameView(game, viewerId) {
	const seat = seatOf(game, viewerId);
	const isPlayer = seat !== -1;
	const finished = game.status === 'finished';

	return {
		id: game._id.toString(),
		status: game.status,
		vsAI: game.vsAI,
		version: game.version,
		shotCount: game.shotCount,
		createdAt: game.createdAt,
		updatedAt: game.updatedAt,
		finishedAt: game.finishedAt,
		players: game.players.map((player, i) => ({ seat: i, username: player.username, ai: player.ai === true })),
		yourSeat: isPlayer ? seat : null,
		turn: game.status === 'active' ? playerName(game, game.turn) : null,
		yourTurn: isPlayer && game.status === 'active' && game.turn === seat,
		winner: finished ? playerName(game, game.winner) : null,
		youWon: isPlayer && finished ? game.winner === seat : null,
		canJoin: Boolean(viewerId) && !isPlayer && game.status === 'waiting' && !game.vsAI,
		lastShot: toShotView(game, game.lastShot),
		boards: [0, 1].map((i) => boardFor(game, i, seat))
	};
}

// for the lobby list, no boards
export function toGameSummary(game, viewerId) {
	const seat = seatOf(game, viewerId);
	const isPlayer = seat !== -1;
	const finished = game.status === 'finished';

	return {
		id: game._id.toString(),
		status: game.status,
		vsAI: game.vsAI,
		players: game.players.map((player) => player.username),
		shotCount: game.shotCount,
		createdAt: game.createdAt,
		updatedAt: game.updatedAt,
		isYours: isPlayer,
		yourTurn: isPlayer && game.status === 'active' && game.turn === seat,
		winner: finished ? playerName(game, game.winner) : null,
		youWon: isPlayer && finished ? game.winner === seat : null
	};
}
