# Krikbuzz Live

Real-time cricket match centre with ball-by-ball streaming, over predictions, moderated fan chat, and grounded AI commentary & Q&A.

- Problem statement: [SPEC.md](./SPEC.md)
- Architecture plan: [docs/PLAN.md](./docs/PLAN.md)
- Interview walkthrough: [docs/WALKTHROUGH.md](./docs/WALKTHROUGH.md)

## Quick Start (Local)

Requirements: **Node.js 20+**, **npm 10+**, and a **MongoDB** URI.

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env` from `.env.example` (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Build client + server and run:
   ```bash
   npm run build
   npm start
   ```
   Open `http://localhost:3000`.

### Scripts
| Command | Purpose |
|---|---|
| `npm run dev` | Server in watch mode (`http://localhost:3000`) |
| `npm run dev:client` | Vite dev server (`http://localhost:5173`, proxies `/api` and `/ws`) |
| `npm run build` | Builds `client/dist` and compiles `server/dist` |
| `npm start` | Starts single Express service (`node server/dist/index.js`) |
| `npm test` | Runs Vitest suite (`server/`) |
| `npx tsx scripts/loadtest.ts <baseUrl>` | 50-client WS fan-out + 10-client 20 s reconnect load test |

## Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | — | Secret for Bearer JWTs (min 16 chars) |
| `ADMIN_EMAIL` | Yes | — | Seeded admin login email |
| `ADMIN_PASSWORD` | Yes | — | Seeded admin password (min 6 chars) |
| `PORT` | No | `3000` | HTTP + WS server port |
| `SIM_INTERVAL_MS` | No | `2500` | Demo ball cadence in ms (`500..3000`) |
| `BALL_RETENTION_HOURS` | No | `6` | MongoDB TTL for `balls` collection |
| `LLM_API_KEY` | No | `""` | Gemini or Groq API key (empty uses mock provider) |
| `LLM_PROVIDER` | No | `gemini` | `gemini` or `groq` |
| `LLM_MODEL` | No | provider default | Override LLM model name |
| `CORS_ORIGIN` | No | `""` | Comma-separated extra origins if needed |
| `REDIS_URL` | No | `""` | Optional Redis pub/sub URL |

## Architecture Overview
- **Single deployed service:** Express serves `/api/*`, attaches raw `ws` at `/ws`, and serves the built React/Vite client (`client/dist`) with SPA fallback.
- **Data & simulator:** `MatchSimulator` drives match `demo` every 2.5 s using planned-start scheduling (no cadence drift), a single-flight mutex shared with `POST /api/matches/:id/simulate`, and atomic `$inc` sequence numbers (`seq`) that never reset across innings or cycles.
- **Scoreboard:** Derived solely on the server by one pure function `deriveScoreboard(balls)` (handling wides, no-balls, byes, strike rotation, all out, and chases).

## How Reconnect Replay Works
1. On `/ws?matchId=<id>&since=<seq>`, the server **subscribes to the match room bus and buffers live events FIRST**, before any database query.
2. It replays retained balls (`seq > since`, ascending) in batches of `200`.
3. It drains the buffer sorted by `seq`, dropping any `seq <= lastSentSeq` to prevent duplicates, then emits `replay_complete` and switches to `LIVE`.
4. When `since` is omitted, the server uses the **last published ball's `seq`** (never pre-save `match.lastSeq`) as the watermark and sends a `scoreboard` snapshot.

## How AI Is Kept from Inventing Stats
- **Commentary:** Balls broadcast immediately with a deterministic template line. AI commentary runs in the background from ball facts only, is cached by SHA-256 `factsHash`, and any line containing a number not present in the ball's facts is rejected.
- **Ask the match:** The LLM only classifies the question into `{ intent, args }` from a fixed 10-intent allow-list validated with Zod. The server queries the current cycle in MongoDB and fills a template; unknown players, future predictions, and prompt injections are refused.

## What Breaks First at 100,000 Fans
1. **Single Node process limits:** 100,000 open WebSocket connections exhaust file descriptors, RAM, and single-core event-loop time during JSON fan-out.
2. **In-memory state:** `InProcessBus` and in-memory `rateLimit.ts` only work on one instance.
3. **Database contention:** Burst reconnects hitting MongoDB simultaneously for replay/state.
- **Scaling path:** Pre-serialize each ball payload once (already implemented), run multiple Express/WS instances behind a sticky/load-balanced proxy using Redis pub/sub (`ws/bus.ts`), move rate limits to Redis, and serve initial state/replays from Redis or MongoDB read replicas.
