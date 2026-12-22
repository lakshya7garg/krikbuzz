# Krikbuzz Live — Walkthrough

Plain-English notes for every phase, built for interview prep.

---

## Phase 1: Skeleton and Live Deploy

### Architecture in one sentence
One Node/Express HTTP server hosts the REST API (`/api/*`), attaches a raw `ws` WebSocket server (`/ws`), and serves the compiled React/Vite frontend (`client/dist`), so deployment is a single service with no CORS headaches.

### Key pieces and why they are written this way

1. **Startup env validation (`server/src/config/env.ts`)**
   - Uses Zod to parse `process.env` before connecting to MongoDB or opening a port.
   - Fails fast with a list of bad/missing keys (without ever printing secret values).
   - `LLM_API_KEY` and `REDIS_URL` are optional right now so Phase 1 can deploy before AI or Redis are wired up.
   - `MONGODB_URI` is validated to start with `mongodb://` or `mongodb+srv://`.

2. **MongoDB connection (`server/src/config/db.ts`)**
   - Attaches `error`, `disconnected`, and `reconnected` listeners so drops show up clearly in server logs.
   - Uses `serverSelectionTimeoutMS: 10000` so bad credentials or blocked Atlas IPs fail in 10 seconds with a clear hint instead of hanging forever.

3. **Express app factory (`server/src/app.ts`)**
   - Separated from `server/src/index.ts` so Supertest can import `createApp()` directly without binding a port or needing a live database for pure HTTP contract checks like `/api/health`.
   - Route order matters:
     1. `/api/health` returns `{"status":"ok"}`.
     2. Any other `/api/*` request returns a JSON `404` (never falls through to `index.html`).
     3. Static files from `client/dist`.
     4. Non-API `GET` fallback serves `client/dist/index.html` so React routes work on refresh.
     5. Central `errorHandler` sits last.
   - Express 5 gotcha avoided: uses `app.use(...)` for the SPA fallback instead of `app.get('*')`, which throws in `path-to-regexp` v8.

4. **Central error handler (`server/src/middleware/errorHandler.ts`)**
   - Always returns `{ error: { code, message } }`.
   - Handles custom `HttpError` and malformed JSON (`SyntaxError` with status `400`).
   - Unknown errors log full details on the server but send only a generic `500` JSON body to clients — never a stack trace.

5. **Raw WebSocket hub (`server/src/ws/hub.ts`)**
   - Built with `ws` (not Socket.IO) because evaluation tests connect with a raw WebSocket client.
   - Parses `matchId` (required) and optional `since` (must be a non-negative integer); closes invalid connections with code `1008` (Policy Violation).
   - Runs a 25 s protocol ping/pong heartbeat to terminate dead connections.
   - In Phase 1 it echoes messages back to the sender so we can verify `wss://` works through Render's proxy before building replay-then-live fan-out in Phase 4.

6. **React client shell (`client/`)**
   - Vite dev server proxies `/api` and `/ws` to `http://localhost:3000` / `ws://localhost:3000`, matching production where everything shares one origin.
   - `tokens.css` defines the Krikbuzz palette and typography (`Barlow Semi Condensed` + `Figtree`) upfront, respecting `prefers-reduced-motion` and keyboard focus outlines.
   - The page checks `/api/health` and opens `/ws?matchId=demo&since=0` so you can verify both in one glance on the live URL.

---

## Phase 2: Auth and Roles (Part A)

### Key pieces and why they are written this way

1. **Email normalization & unique index (`server/src/models/User.ts`)**
   - `email` is trimmed and lowercased both in the Mongoose schema and in `authService.ts`, backed by a unique index `{ email: 1 }`.
   - `passwordHash` has `select: false` so normal queries can never accidentally return it. Only `loginUser()` explicitly opts in with `.select('+passwordHash')`.
   - Passwords require a minimum of **6 characters** (simple test accounts work), hashed with `bcryptjs` (10 salt rounds).

2. **Server-enforced roles & mass-assignment protection (`server/src/routes/auth.ts`, `services/authService.ts`)**
   - Zod strips unknown keys from `POST /api/auth/signup`, and `signupUser()` hardcodes `role: 'fan'`. Even if a client sends `{"role":"admin"}`, they become a `fan`.
   - `seedAdminFromEnv()` runs idempotently at startup using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Re-running it never duplicates the admin account.

3. **Stateless JWT & role middleware (`server/src/middleware/auth.ts`)**
   - Tokens carry `{ sub: userId, role }` with an expiry (`JWT_EXPIRES_IN`, default `7d`).
   - `createRequireAuth()` handles missing headers, bad signatures, and expired tokens cleanly, returning HTTP `401` in `{ error: { code, message } }`.
   - `requireRole('admin')` enforces role checks on the server and returns HTTP `403` for fans.

4. **Rate limiting (`server/src/middleware/rateLimit.ts`)**
   - Sliding-window in-memory limiter (default 20 requests / 60 s per IP on signup/login), returning HTTP `429` with `Retry-After`.
   - Cleans up stale keys opportunistically so the map cannot grow unbounded.

---

## Phase 3: Data Core, Simulator, and Match REST API (Parts B–D)

### Key pieces and why they are written this way

1. **Pure scoreboard derivation (`server/src/domain/scoreboard.ts`)**
   - `deriveScoreboard(balls)` is a single pure function on the server (the client never recalculates the score — it renders what the server sends).
   - Exact cricket rules:
     - **Wide:** adds runs to team & bowler, **not** a legal ball, **not** a ball faced by the batter.
     - **No-ball:** adds `1 + runsOffBat` to team & bowler, credits bat runs to the batter, **not** a legal ball (counts as a ball faced by the batter per cricket laws).
     - **Bye / Leg-bye:** **is** a legal ball, adds runs to team total only (not credited to batter, not charged to bowler).
     - **Wicket:** increments wickets; credited to the bowler for every dismissal except `run-out`.
     - **Overs & Run Rate:** overs are `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`, run rate is rounded to 2 decimals (`(runs * 6) / legalBalls`).
     - **Cricket ball label:** `formatBallLabel(over, ballInOver)` outputs `${over - 1}.${ballInOver}`, so the 4th ball of over 7 is `"6.4"`, not `"7.4"`.
   - **Ball retention:** `balls` carries a MongoDB TTL index on `createdAt` (`expireAfterSeconds: 21600`, ~6 hours) so Atlas free-tier storage stays bounded while `matches.lastSeq` persists forever.

2. **Deterministic seeded T20 script (`server/src/domain/t20Script.ts`)**
   - Mulberry32 PRNG with fixed seed `20261222` generates the exact same T20 match every cycle (Innings 1: **174/7 in 20.0**, Innings 2: **180/2 in 17.0** — BLR wins by 8 wickets, finishing early).
   - Because every delivery's `factsHash` repeats every cycle, Phase 8 AI commentary caching hits ~100% after Cycle 1.
   - Instant template lines (`buildTemplateLine`) state only ball facts — no invented shot direction, fielding position, or match narrative.

3. **Simulator & restart recovery (`server/src/services/simulator.ts`)**
   - Uses chained `setTimeout` (never `setInterval`) so slow DB writes cannot stack overlapping ticks.
   - A single-flight mutex (`tickInFlight`) is shared by the timer loop and admin `POST /api/matches/:id/simulate` — two simultaneous calls return one `200` and one `409 TICK_IN_FLIGHT`, never duplicating a `seq`.
   - `seq` is allocated atomically via `$inc` on `Match.lastSeq` and **never resets** across innings, cycle rollovers, or 6-hour ball pruning.
   - `lastPublishedSeq` is updated **after** the ball is saved (right before publishing to `ws/bus.ts`), so Phase 4's WS hub never uses the pre-save `match.lastSeq` as a watermark and never drops an in-flight ball.
   - On restart, `recover()` reconciles `lastSeq = max(match.lastSeq, maxBall.seq)` and restores `currentCycle`, `currentInnings`, `closedThroughOver`, and `scriptCursor` from the latest saved ball.
   - `closeOverBeforeBall()` runs **synchronously before** an over's first ball is saved or broadcast — ready for Phase 6 to lock predictions right there.

4. **In-process event bus (`server/src/ws/bus.ts`)**
   - `MatchBus` (`publish` / `subscribe`) decouples the simulator from WebSocket delivery. In Phase 3 nothing subscribes yet; Phase 4 attaches the raw `ws` hub, and Phase 9 (G1) can swap in Redis pub/sub behind the same interface.

5. **Match REST endpoints (`server/src/routes/matches.ts`, `services/matchService.ts`)**
   - `GET /api/matches` — lists matches with derived current-cycle scoreboards.
   - `GET /api/matches/:id/state` — returns match info, `cycle`, `lastPublishedSeq`, `scoreboard`, and `openPrediction`.
   - `GET /api/matches/:id/balls?since=` — validates `since` (`400` on negative/non-integer), returns `404` for unknown match, returns ordered retained balls with `seq > since`, plus `oldestRetainedSeq` and `truncated` when the client asks before the 6-hour retention window.
   - `POST /api/matches/:id/simulate` — gated by `requireAuth` (`401`) and `requireRole('admin')` (`403`), advances one tick via the shared mutex.

---

## Phase 4 (Part 1): WebSocket Hub & Reconnect Replay

- **Subscribe-then-replay (`server/src/ws/hub.ts`):** When a client connects with `?since=N`, the socket joins the room and buffers live `MatchBus` events *before* querying MongoDB in batches of 200. After DB replay finishes, buffered balls with `seq > lastSentSeq` are flushed in order and duplicates (`seq <= lastSentSeq`) are dropped, ending with `replay_complete`.
- **Omitted `since` watermark:** Never reads `match.lastSeq` (which is `$inc`'d before the ball is saved). Uses `lastPublishedSeq` from the last saved/published ball so an in-flight ball is never skipped.
- **One-time serialization & backpressure:** Each live event is `JSON.stringify`'d once per room broadcast. Buffers are capped (`500` events) and slow sockets exceeding `1 MB` `bufferedAmount` are closed (`1011`).

## Phase 6 (Part 2): Predictions & Cross-Cycle Leaderboard

- **Pre-ball over lock (`simulator.ts`):** Before the first delivery of over `k` is saved or broadcast, `closeOverBeforeBall()` updates `Match.closedThroughOver`, locks pending `Prediction` docs, and emits `prediction_locked`. No background task race is possible.
- **Settlement & voiding (`predictionService.ts`):** On over end, `settleOverPredictions()` idempotently scores `pending` picks (`10` exact, `3` neighbour, `0` miss) using total runs including extras. Early innings end (all out / target chased) marks unbowled overs as `void`.
- **Leaderboard:** Aggregates `status: 'scored'` across all cycles with a stable tie-break (`points`, `exactHits`, `nearHits`, `predictions`, `name`, `userId`).

## Phase 7 (Part 3): Fan Chat & Moderation

- **Rate limit:** Sliding-window `5` messages / `10 s` per user (`429` with `Retry-After`).
- **Two-stage moderation (`moderationService.ts`):** Instant local filter (English, Hindi, Hinglish, leetspeak/letter-swap normalization), followed by `LLMProvider.moderateText` with a `2 s` timeout. If the LLM times out or no key is set, the local word list decides. Blocked messages return `422` and are never saved or broadcast.

## Phase 8 (Part 4): Grounded AI Commentary & Ask

- **Non-blocking commentary (`commentaryService.ts`):** Balls broadcast immediately with `templateLine`. Background enrichment checks `CommentaryCache` by SHA-256 `factsHash`, validates that every number in any generated line exists in the ball facts, updates `Ball`, and pushes `{"type":"commentary","seq",...}`.
- **Ask the match (`askService.ts`):** Bearer-authenticated + rate-limited. The LLM only returns `{ intent, playerName }` validated with Zod (keyword fallback if down). Answers are computed from MongoDB current-cycle balls and formatted from templates; unknown players, predictions, and prompt injections return a polite refusal.

## Phases 5, 6 & 7 (Parts 5–7): UI & Hardening

- **"Scorebook that wakes up":** Paper `#F6F8F7`, ink `#14213D`, pitch `#1F6F50`, tabular `Barlow Semi Condensed` scores, `Figtree` text, signature `OverStrip`, 1.5 s `FOUR`/`SIX`/`WICKET` colour flood + word badge (skipped during replays), `prefers-reduced-motion`, vibration toggle, `aria-live="polite"`, mobile bottom tabs at `360 px`, and 2-column desktop layout.
- **Hardening:** Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), configurable CORS, `100 kb` JSON body limit, no secrets in logs, and graceful shutdown.
