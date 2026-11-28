import { hideShips, isOnBoard, isSunk, isValidShot, shipSquares } from '@jason-te-sde/arcade-core';

export const AI_USERNAME = 'Admiral Bot';

// Picks the AI's next shot. It only looks at hideShips(board), so it can't see
// ships it hasn't found. Each square gets a score for how many ways the remaining
// ships could fit over it. If there are hits on a ship that isn't sunk yet, only
// placements through those hits count (target mode).
export function chooseAiShot(board, random = Math.random) {
	const view = hideShips(board);
	const size = view.size;
	const key = (x, y) => y * size + x;

	const shots = new Map(view.shots.map((shot) => [key(shot.x, shot.y), shot.hit]));
	const sunk = new Set(view.ships.flatMap((ship) => shipSquares(ship)).map((s) => key(s.x, s.y)));
	const hasOpenHits = view.shots.some((shot) => shot.hit && !sunk.has(key(shot.x, shot.y)));
	const afloat = view.ships.filter((ship) => !isSunk(view, ship));

	const scores = new Map();

	function countPlacements(throughHitsOnly) {
		for (const ship of afloat) {
			for (const direction of ['horizontal', 'vertical']) {
				for (let y = 0; y < size; y++) {
					for (let x = 0; x < size; x++) {
						const squares = shipSquares({ ...ship, x, y, direction });
						if (!squares.every((s) => isOnBoard(view, s.x, s.y))) continue;
						// can't be on a miss or on a sunk ship
						if (squares.some((s) => shots.get(key(s.x, s.y)) === false || sunk.has(key(s.x, s.y)))) {
							continue;
						}
						const hits = squares.filter((s) => shots.get(key(s.x, s.y)) === true).length;
						if (throughHitsOnly && hits === 0) continue;

						const weight = throughHitsOnly ? 10 ** hits : 1;
						for (const s of squares) {
							if (!shots.has(key(s.x, s.y))) {
								scores.set(key(s.x, s.y), (scores.get(key(s.x, s.y)) ?? 0) + weight);
							}
						}
					}
				}
			}
		}
	}

	if (hasOpenHits) countPlacements(true);
	if (scores.size === 0) countPlacements(false);

	let candidates;
	if (scores.size > 0) {
		const best = Math.max(...scores.values());
		candidates = [...scores].filter(([, score]) => score === best).map(([k]) => k);
	} else {
		// fallback, shouldn't happen
		candidates = [];
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) if (isValidShot(view, x, y)) candidates.push(key(x, y));
		}
	}

	const pick = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
	return { x: pick % size, y: Math.floor(pick / size) };
}
