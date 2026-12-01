# jason-te-arcade-api

Backend for my arcade's Battleship game, built with Hono, Node and MongoDB. It handles accounts, sessions and all the game rules (ship placement, turns, hits and misses, game over).

Live: https://jason-te-arcade-api.onrender.com (try `GET /api/games`). The site is https://jason-te-arcade.onrender.com.

Only the SvelteKit app ([arcade](https://github.com/jason-te-sde/arcade)) calls this API. The browser never talks to it directly.

```
Browser -> SvelteKit server (arcade) -> this API -> MongoDB
```

The board logic (`createRandomBoard`, `isValidShot`, `updateBoard`, `isGameComplete`, `hideShips`) comes from my package [@jason-te-sde/arcade-core](https://www.npmjs.com/package/@jason-te-sde/arcade-core).

## Running locally

Needs Node 22.17+ and MongoDB (Atlas, or local with `docker run -d -p 27017:27017 mongo:7`).

```bash
npm install
cp .env.example .env   # set MONGODB_URI
npm run dev            # http://localhost:3000
```

- `npm run dev`: start with `--watch` and `.env`
- `npm start`: start (used by Render)
- `npm test`: tests (needs MongoDB running, uses a separate test database)

Environment variables:

| Name | |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string (required, not committed) |
| `MONGODB_DB` | database name, default `arcade` |
| `PORT` | default 3000, Render sets it |
| `AUTH_RATE_LIMIT` | login/signup attempts per IP per minute, default 20 |

## Files

- `server.js` starts the server, `app.js` sets up middleware, routes, `notFound` and `onError`
- `db.js` connects to MongoDB once and creates the indexes
- `routes/auth.js`, `routes/games.js` the endpoints
- `models/` database code, and the functions that build what each player is allowed to see
- `lib/validate.js` input validation
- `lib/security.js` bcrypt helpers (`reallyReallySecureHashPassword`, `reallyReallySecureCheckPassword`, `reallyReallySecureCheckLogin`)
- `lib/auth.js` reads the `sid` cookie and loads the user
- `lib/rateLimit.js` rate limit for login and signup
- `lib/ai.js` the AI opponent

## Auth

- Passwords are hashed with bcrypt (12 rounds) before they are saved. Emails are lowercased and have a unique index.
- Login creates a session (random UUID) in the `sessions` collection that expires after 7 days. A TTL index removes expired sessions.
- The SvelteKit server stores the session id in an HttpOnly cookie and sends it to the API as `Cookie: sid=<id>`.
- Logout deletes the session from the database.
- Wrong email and wrong password return the same 401 message.

## Errors

All errors look like `{ "error": "message" }`.

| Status | When |
| --- | --- |
| 200 | OK |
| 201 | created (account, game, joining a game, a shot) |
| 400 | bad JSON, missing/wrong fields, bad id, shot outside the board |
| 401 | not logged in, or wrong email/password |
| 403 | logged in but not allowed (not a player in the game, joining an AI game) |
| 404 | game or route not found |
| 409 | conflicts with the current state (email taken, game full, not your turn, square already shot, game not started or over) |
| 429 | too many login/signup attempts |
| 500 | anything unexpected (logged on the server) |

## Endpoints

"Login" = needs a valid `Cookie: sid=<sessionId>`.

### POST /api/auth/signup

Body: `{ "email", "password", "username"? }`. Password needs 8+ characters. If there is no username, the part of the email before the @ is used, so other players don't see emails.

- 201 `{ "user": { "id", "email", "username", "createdAt" } }`
- 400 invalid input, 409 email already used, 429 too many attempts

### POST /api/auth/login

Body: `{ "email", "password" }`

- 200 `{ "sessionId", "expiresAt", "user": { ... } }`
- 400 invalid input, 401 wrong email or password, 429 too many attempts

### POST /api/auth/logout

Login. Deletes the session. 200 `{ "ok": true }`, 401 if not logged in.

### GET /api/auth/me

Login. 200 with `{ "id", "email", "username", "createdAt" }`, 401 if not logged in.

### GET /api/games

Works without login. Boards are not included.

```json
{
  "waiting": [],
  "mine": [],
  "finished": []
}
```

- `waiting`: games waiting for a second player (not your own)
- `mine`: games you are in (empty if logged out)
- `finished`: recently finished games, anyone can view them

Each game in the lists:

```json
{ "id": "...", "status": "active", "vsAI": false, "players": ["alice", "bob"], "shotCount": 12,
  "createdAt": "...", "updatedAt": "...", "isYours": true, "yourTurn": false, "winner": null, "youWon": null }
```

### POST /api/games

Login. Creates a game and places both fleets randomly. Optional body: `{ "opponent": "human" }` (default, waits for a player) or `{ "opponent": "ai" }` (starts right away against the AI).

- 201 with the game, plus a `Location` header
- 400 bad opponent, 401

### GET /api/games/:id

Returns one game.

```json
{
  "id": "...", "status": "active", "vsAI": false, "version": 7, "shotCount": 6,
  "createdAt": "...", "updatedAt": "...", "finishedAt": null,
  "players": [{ "seat": 0, "username": "alice", "ai": false }, { "seat": 1, "username": "bob", "ai": false }],
  "yourSeat": 0, "turn": "alice", "yourTurn": true, "winner": null, "youWon": null, "canJoin": false,
  "lastShot": { "seat": 1, "by": "bob", "x": 3, "y": 7, "hit": true, "sunk": null },
  "boards": [
    { "size": 10, "ships": [{ "name": "carrier", "length": 5, "x": 0, "y": 0, "direction": "vertical" }], "shots": [] },
    { "size": 10, "ships": [{ "name": "carrier", "length": 5 }], "shots": [{ "x": 3, "y": 4, "hit": true }] }
  ]
}
```

`boards[i]` is the board of the player in seat `i`. During a game you get your own board in full, but the opponent's board only has the shots and the sunk ships. Ships still afloat only have `name` and `length`. After the game is over both boards are shown in full. `x` is the column and `y` the row (0-9). `version` goes up on every change.

- 200
- 400 bad id, 401 logged out and the game isn't finished, 403 not a player and the game is in progress, 404

### POST /api/games/:id/players

Login. Join a waiting game as the second player. The creator goes first.

- 201 with the game
- 400 bad id, 401, 403 AI game, 404, 409 your own game / already full

### POST /api/games/:id/shots

Login. Body: `{ "x": 4, "y": 7 }`

```json
{
  "shot": { "seat": 0, "by": "alice", "x": 4, "y": 7, "hit": true, "sunk": "destroyer" },
  "reply": null,
  "game": {}
}
```

In an AI game, `reply` is the AI's shot back.

- 201
- 400 x/y not whole numbers 0-9, 401, 403 not a player, 404, 409 game not started or over, not your turn, square already shot

When the last ship sinks the game becomes `finished` and has a `winner`.

## Database

```js
// users (unique index on email)
{ _id, email, username, passwordHash, createdAt }

// sessions (TTL index on expiresAt)
{ _id: '<uuid>', userId, expiresAt, createdAt }

// games
{
  _id, status: 'waiting' | 'active' | 'finished', vsAI,
  players: [{ userId, username }, ...],
  boards: [board, board],   // boards[i] = player i's ships and the shots fired at them
  turn: 0 | 1, winner: 0 | 1 | null,
  lastShot, shotCount, version, createdAt, updatedAt, finishedAt
}
```

## AI opponent

`lib/ai.js` only gets the board through `hideShips`, so it can't see ships it hasn't hit. It scores each square by how many ways the remaining ships could still fit there, and after a hit it only looks at placements that go through that hit, so it finishes the ship first.

## Testing with curl

```bash
curl -X POST localhost:3000/api/auth/signup -H 'content-type: application/json' \
  -d '{"email":"sam@example.com","password":"password123"}'

curl -X POST localhost:3000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"sam@example.com","password":"password123"}'

curl -X POST localhost:3000/api/games -H 'cookie: sid=<sessionId>'
curl localhost:3000/api/games/<id> -H 'cookie: sid=<sessionId>'
```

## Render

`render.yaml` sets up both services (this API and the arcade frontend): New > Blueprint, pick this repo, and enter `MONGODB_URI`.

Or by hand: Web Service, Node, build `npm install`, start `npm start`. Environment: `MONGODB_URI` and `NODE_VERSION=24`. Atlas Network Access has to allow `0.0.0.0/0`.
