import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRandomBoard, createRng, isGameComplete, isValidShot, updateBoard } from '@jason-te-sde/arcade-core';
import { chooseAiShot } from '../lib/ai.js';

const board = () => ({
	size: 10,
	ships: [
		{ name: 'carrier', length: 5, x: 0, y: 0, direction: 'horizontal' },
		{ name: 'battleship', length: 4, x: 0, y: 2, direction: 'horizontal' },
		{ name: 'cruiser', length: 3, x: 0, y: 4, direction: 'horizontal' },
		{ name: 'submarine', length: 3, x: 0, y: 6, direction: 'horizontal' },
		{ name: 'destroyer', length: 2, x: 6, y: 6, direction: 'vertical' }
	],
	shots: []
});

test('the AI only picks squares it has not fired at', () => {
	let b = createRandomBoard(createRng(1));
	for (let i = 0; i < 60; i++) {
		const { x, y } = chooseAiShot(b, createRng(i));
		assert.equal(isValidShot(b, x, y), true);
		b = updateBoard(b, x, y);
	}
});

test('after a hit, the AI fires next to it', () => {
	const b = updateBoard(board(), 6, 7); // hits the destroyer at (6,6)-(6,7)
	const { x, y } = chooseAiShot(b, () => 0);
	assert.equal(Math.abs(x - 6) + Math.abs(y - 7), 1);
});

test('after two hits in a line, the AI keeps going along that line', () => {
	const b = updateBoard(updateBoard(board(), 2, 0), 3, 0); // two carrier squares
	const { x, y } = chooseAiShot(b, () => 0.5);
	assert.equal(y, 0);
	assert.ok(x === 1 || x === 4);
});

test('the AI cannot see ships it has not found', () => {
	// Two boards that differ only in where an unhit ship is give the same first shot.
	const a = board();
	const b = board();
	b.ships[4] = { name: 'destroyer', length: 2, x: 9, y: 0, direction: 'vertical' };
	assert.deepEqual(chooseAiShot(a, () => 0.3), chooseAiShot(b, () => 0.3));
});

test('the AI sinks a whole fleet in well under 100 shots', () => {
	for (let seed = 0; seed < 5; seed++) {
		let b = createRandomBoard(createRng(seed));
		const random = createRng(seed + 100);
		let shots = 0;
		while (!isGameComplete(b)) {
			const { x, y } = chooseAiShot(b, random);
			b = updateBoard(b, x, y);
			shots++;
		}
		assert.ok(shots < 80, `seed ${seed}: ${shots} shots`);
	}
});
