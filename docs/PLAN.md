# Krikbuzz Live — Architecture & Build Plan

Source of truth: [SPEC.md](../SPEC.md). Project rules: [AGENTS.md](../AGENTS.md).
**Conflict check:** `AGENTS.md` and `SPEC.md` do **not** contradict each other. `AGENTS.md`'s 2.5 s simulator interval satisfies `SPEC.md`'s "at least one ball every 3 seconds", and the added choices (`ws`, MongoDB, `cycle`, commentary caching, Hindi/Hinglish word list) refine `SPEC.md` without altering its contract.

---

## 1. Folder Structure

### Root
- `package.json` — root workspace scripts to build client + server, run tests, and start the single Express service.
- `tsconfig.base.json` — shared strict TypeScript compiler options inherited by client and server.
- `.env.example` — template of required server env vars (`MONGODB_URI`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, `PORT`, `SIM_INTERVAL_MS`, `BALL_RETENTION_HOURS`, `REDIS_URL`).
- `docs/PLAN.md` — this approved plan (structure, models, API/WS contracts, replay, simulator, phases, risks).
- `docs/WALKTHROUGH.md` — plain-English explanation of key logic, appended at the end of every phase for interview prep.

### `server/`
- `server/package.json` — backend dependencies (`express`, `ws`, `mongoose`, `bcryptjs`, `jsonwebtoken`, `zod`, `dotenv`) and dev/test deps (`typescript`, `tsx`, `vitest`, `supertest`, `@types/*`).
- `server/tsconfig.json` — compiles `server/src` to `server/dist`.
- `server/vitest.config.ts` — Vitest configuration for unit and Supertest/WS integration tests.
- `server/src/index.ts` — process entry point: connects MongoDB, seeds admin & `demo` match, mounts HTTP + `/ws`, starts simulator, handles graceful shutdown.
- `server/src/app.ts` — constructs the Express app (JSON body parser, security headers, API routers, error handler, static `client/dist` + SPA fallback) so tests import it cleanly.
- `server/src/config/env.ts` — validates and exports typed environment configuration at startup (fail fast on missing secrets).
- `server/src/config/db.ts` — Mongoose connection management, retry logging, and test disconnect helper.
- `server/src/models/User.ts` — `users` Mongoose model (email, passwordHash, name, role).
- `server/src/models/Match.ts` — `matches` Mongoose model (matchId, teams, status, `currentCycle`, `lastSeq`, `scriptCursor`, `currentInnings`, `closedOvers` tracking).
- `server/src/models/Ball.ts` — `balls` Mongoose model with unique `(matchId, seq)` index, ~6-hour TTL retention index, and full delivery facts + commentary status.
- `server/src/models/Prediction.ts` — `predictions` Mongoose model with unique `(matchId, cycle, innings, over, userId)` index and `pending | scored | void` status.
- `server/src/models/ChatMessage.ts` — `chatmessages` Mongoose model for persisted fan chat per match.
- `server/src/models/CommentaryCache.ts` — `commentarycaches` Mongoose model caching AI commentary lines by SHA-256 hash of ball facts.
- `server/src/models/InningsSummary.ts` — `inningssummaries` Mongoose model (G2) storing 3 factual highlights and grounded stats snapshot per `(matchId, cycle, innings)`.
- `server/src/domain/scoreboard.ts` — single pure function (server source of truth) deriving runs, wickets, overs (legal balls only), run rate, batters, bowlers, target, required rate, and current over strip from stored balls.
- `server/src/domain/predictions.ts` — pure helpers for run buckets (`0-5`, `6-10`, `11+`), neighbour check, and scoring (`10` exact / `3` neighbour / `0` miss).
- `server/src/domain/ballFacts.ts` — pure helpers to format cricket ball labels (`${over - 1}.${ballInOver}`, e.g. `6.4`), compute deterministic SHA-256 `factsHash`, and generate strictly factual template commentary lines.
- `server/src/domain/t20Script.ts` — deterministic, seeded 2-innings T20 script generator (teams, XIs, weighted deliveries, wides, no-balls, wickets, chase termination).
- `server/src/middleware/auth.ts` — Bearer JWT middleware (`requireAuth`, `optionalAuth`) and server-side role guard (`requireRole('admin')`).
- `server/src/middleware/validate.ts` — Zod validation helper for request bodies, params, and query strings (returns `400`).
- `server/src/middleware/rateLimit.ts` — sliding-window per-user chat limiter (5 messages / 10 s → `429` with `Retry-After`) plus per-user limiter for `/ask`.
- `server/src/middleware/errorHandler.ts` — centralized Express error handler mapping known errors and Mongo duplicate keys cleanly without leaking internals.
- `server/src/services/authService.ts` — signup (always assigns `fan`, min 6-char password), login, bcrypt hashing/verification, JWT signing, and idempotent env-based admin seeding.
- `server/src/services/matchService.ts` — match listing, batched `seq`-based ball queries (within ~6 h retention), current-cycle scoreboard state, and open prediction window calculation.
- `server/src/services/predictionService.ts` — next-unstarted-over check, synchronous over-closing before an over's first ball is saved/broadcast, idempotent settlement (`scored`), early-innings voiding (`void`), and cross-cycle leaderboard aggregation.
- `server/src/services/moderationService.ts` — fast English + Hindi/Hinglish word/pattern filter paired with LLM moderation under a strict timeout and safe fallback.
- `server/src/services/chatService.ts` — moderates chat input, persists allowed messages, and broadcasts them via the WS hub.
- `server/src/services/commentaryService.ts` — cache-first background AI commentary worker (facts-only prompt, no invented shot/field/narrative), rate-limited ahead-of-time batch pre-warming, DB update, and WS `commentary` push.
- `server/src/services/askService.ts` — maps natural-language questions via the LLM to one allow-listed query + args, executes it on stored data, and formats the answer strictly from templates (refusing unknown questions).
- `server/src/services/inningsSummaryService.ts` — G2 service generating 3 strictly factual highlights from computed innings stats when an innings finishes.
- `server/src/services/llm/provider.ts` — single `LLMProvider` interface (`generateCommentary`, `classifyAskIntent`, `moderateText`, `generateInningsSummary`) so providers are swappable.
- `server/src/services/llm/httpProvider.ts` — concrete LLM adapter (configured via env for Gemini / Groq / OpenRouter) with strict timeout, JSON validation, and server-only API key.
- `server/src/services/llm/mockProvider.ts` — deterministic offline provider used in tests and when no LLM key is set.
- `server/src/services/simulator.ts` — always-live `demo` loop (2.5 s cadence, no pauses across overs/innings/cycles), single-flight mutex, atomic `seq` allocation, pre-ball over closing, `lastPublishedSeq` tracking, restart recovery, and manual admin trigger.
- `server/src/ws/bus.ts` — pub/sub bus interface with `InProcessBus` default and optional `RedisBus` adapter (G1).
- `server/src/ws/hub.ts` — raw `ws` server mounted at `/ws`, room management per `matchId`, batched replay-then-live buffering/dedup, `lastPublishedSeq` watermark when `since` is omitted, heartbeat ping/pong, and pre-serialized fan-out.
- `server/src/routes/health.ts` — `GET /api/health`.
- `server/src/routes/auth.ts` — `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`.
- `server/src/routes/matches.ts` — `GET /api/matches`, `GET /api/matches/:id/balls`, `GET /api/matches/:id/state`, `POST /api/matches/:id/simulate`.
- `server/src/routes/predictions.ts` — `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, `GET /api/matches/:id/predictions/me`.
- `server/src/routes/chat.ts` — `POST /api/matches/:id/chat`, `GET /api/matches/:id/chat`.
- `server/src/routes/ask.ts` — `POST /api/matches/:id/ask` (Bearer auth required).
- `server/src/__tests__/auth.test.ts` — signup/login, 6-char min password, bcrypt hash check, role tampering ignored, admin-only simulate enforcement.
- `server/src/__tests__/scoreboard.test.ts` — unit tests for pure scoreboard math (wides, no-balls, wickets, overs, `6.4` labels, run rate, chase, over strip).
- `server/src/__tests__/matches.test.ts` — `/api/health`, `/api/matches`, `/api/matches/:id/balls?since=` ordering, batching, retention metadata, and validation.
- `server/src/__tests__/simulator.test.ts` — deterministic script, cycle rollover without resetting `seq`, wide/no-ball handling, restart recovery, and 6 h retention safety (`lastSeq` preserved).
- `server/src/__tests__/wsReplay.test.ts` — raw `ws` tests verifying batched replay order, live ball arriving *during* replay not lost/duplicated, omitted `since` using `lastPublishedSeq` (not `match.lastSeq`), and reconnect catch-up.
- `server/src/__tests__/wsLoad50.test.ts` — 50 concurrent raw `ws` clients verifying every ball reaches every client in `< 1 s` (also runnable against the live deployed URL).
- `server/src/__tests__/predictions.test.ts` — unit + API tests for buckets, scoring (`10`/`3`/`0`), over closed before first ball save/broadcast, `void` status for unbowled overs, double-prediction uniqueness, and cross-cycle leaderboard totals.
- `server/src/__tests__/chatModeration.test.ts` — rate limit (`429` on 6th message in 10 s), English/Hindi/Hinglish abuse blocked (`422`), LLM timeout fallback to word list.
- `server/src/__tests__/commentaryCache.test.ts` — non-blocking ball broadcast, SHA-256 cache hit avoids repeat LLM calls, facts-only output validation, background commentary push.
- `server/src/__tests__/askGuardrails.test.ts` — Bearer auth required (`401`), grounded template answers from DB, unknown question refusal, LLM cannot invent numbers.
- `server/src/__tests__/inningsSummary.test.ts` — G2 test verifying 3 strictly factual highlights generated and grounded in computed innings stats.
- `server/src/__tests__/redisScaling.test.ts` — G1 test verifying fan-out across two hub instances via Redis pub/sub.

### `client/`
- `client/package.json` — frontend dependencies (`react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `typescript`) and client build/test scripts.
- `client/tsconfig.json` — TypeScript config for the React/Vite app.
- `client/vite.config.ts` — Vite config with dev proxy for `/api` and `/ws` to the local Express server.
- `client/index.html` — HTML shell loading Barlow Semi Condensed and Figtree fonts and mounting `#root`.
- `client/src/main.tsx` — React entry point rendering `App`.
- `client/src/App.tsx` — responsive layout shell (360 px mobile sticky score + bottom tabs Live/Predict/Chat/Ask; desktop 2-column score/feed + tabbed side panel).
- `client/src/styles/tokens.css` — CSS variables for colours (`--paper #F6F8F7`, `--ink #14213D`, `--pitch #1F6F50`, `--four #2455E6`, `--six #6B2FD6`, `--wicket #D7263D`), type scale, spacing, and reduced-motion tokens.
- `client/src/styles/global.css` — base styles, visible keyboard focus, responsive grid, sticky header, bottom tab bar, and 4/6/W moment animations.
- `client/src/types/api.ts` — TypeScript interfaces matching all server REST and WS JSON payloads.
- `client/src/lib/api.ts` — typed `fetch` client attaching Bearer token and surfacing structured errors (`401`, `409`, `422`, `429`).
- `client/src/lib/wsClient.ts` — native WebSocket manager tracking `lastSeq`, reconnecting with exponential backoff + jitter, deduplicating by `seq`, and reporting connection state.
- `client/src/hooks/useAuth.ts` — authentication state hook (signup/login/logout, token persistence in `localStorage`).
- `client/src/hooks/useMatchStream.ts` — coordinates initial state fetch, WS stream, ball/commentary merging, server-sent scoreboard updates (no client-side recalculation), chat updates, leaderboard updates, innings summaries, and moment triggers.
- `client/src/hooks/usePreferences.ts` — persists optional vibration toggle (`navigator.vibrate`) for 4/6/wicket moments.
- `client/src/components/ScoreHeader.tsx` — renders the server-sent `scoreboard` (big tabular score + compact sticky mobile variant), RR/target, 4/6/W colour flood + word badge + rolling number, vibration toggle, and `aria-live="polite"` announcer.
- `client/src/components/OverStrip.tsx` — signature row of the current over's deliveries under the score from server-sent `scoreboard.overStrip`, showing both colour and text labels (`0`, `1`, `4`, `6`, `W`, `Wd`, `Nb`).
- `client/src/components/BallFeed.tsx` — ball-by-ball timeline using server cricket labels (`6.4`), upgrading template lines to AI commentary in place, plus G2 innings summary cards.
- `client/src/components/PredictionsPanel.tsx` — bucket buttons (`0-5`, `6-10`, `11+`) for the next unstarted over, lock status, personal prediction history (`pending` / `scored` / `void`), and cross-cycle live leaderboard table.
- `client/src/components/ChatPanel.tsx` — live fan chat feed, message composer, rate-limit timer feedback (`429`), and moderation message (`422`).
- `client/src/components/AskPanel.tsx` — "Ask the match" form (prompts sign-in if logged out), sample question chips, grounded answer display, and polite refusal state.
- `client/src/components/AuthModal.tsx` — keyboard-accessible login/signup modal (6-char password minimum) triggered when signing in or performing auth-gated actions.
- `client/src/components/AdminControls.tsx` — subtle admin-only "Simulate next ball" control (hidden for fans; enforced server-side).
- `client/src/components/ConnectionBanner.tsx` — inline status banner for connecting, reconnecting/catching up, offline error, and retry action.
- `client/src/components/EmptyState.tsx` — reusable loading skeleton, empty state, and error-with-retry component.

*(Note: No client-side scoreboard logic exists — the UI strictly renders the `scoreboard` sent by the server.)*

---

## 2. MongoDB Models

All schemas enable strict typing and omit `__v` in API serializers.

### 2.1 `users` (`User`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `email` | `String` | required, trimmed, lowercased | Login identifier |
| `passwordHash` | `String` | required | bcrypt hash (10 rounds); never returned in API |
| `name` | `String` | required, trim, 1–60 chars | Display name |
| `role` | `String` | enum `['fan', 'admin']`, default `'fan'` | Never accepted from client signup |
| `createdAt` | `Date` | default `Date.now` | Audit timestamp |

- **Unique constraint:** `{ email: 1 }` (unique).
- **Password validation (API layer):** minimum **6 characters** so simple test accounts are accepted.

### 2.2 `matches` (`Match`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `matchId` | `String` | required, trim | External contract id (e.g. `'demo'`) |
| `title` | `String` | required | Display title (e.g. `"Mumbai Challengers vs Bengaluru Royals"`) |
| `teamA` | `Object` | `{ name, shortName, players: string[] }` | 11 players, seeded |
| `teamB` | `Object` | `{ name, shortName, players: string[] }` | 11 players, seeded |
| `oversLimit` | `Number` | default `20` | T20 format |
| `status` | `String` | enum `['live', 'scheduled', 'completed']`, default `'live'` | Match lifecycle |
| `currentCycle` | `Number` | int ≥ 1, default `1` | Increments each time `demo` loops |
| `lastSeq` | `Number` | int ≥ 0, default `0` | Atomically `$inc`’d **before** ball save; **never resets** (even after 6 h ball pruning). **Do NOT use as WS watermark** |
| `currentInnings` | `Number` | enum `[1, 2]`, default `1` | Active innings in `currentCycle` |
| `scriptCursor` | `Number` | int ≥ 0, default `0` | Index into seeded script for active cycle |
| `closedInnings` | `Number` | enum `[1, 2]`, default `1` | Current innings whose overs are closing |
| `closedThroughOver` | `Number` | int `0..20`, default `0` | Highest over closed for predictions in `currentCycle` + `currentInnings`; updated **before** that over's first ball is saved/broadcast |
| `ballIntervalMs` | `Number` | default `2500` | Simulator cadence (`≤ 3000 ms`) |
| `seed` | `Number` | required | Deterministic PRNG seed |
| `updatedAt` | `Date` | default `Date.now` | Updated on every ball |
| `createdAt` | `Date` | default `Date.now` | Creation timestamp |

- **Unique constraint:** `{ matchId: 1 }` (unique).

### 2.3 `balls` (`Ball`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `matchId` | `String` | required | Matches `Match.matchId` |
| `seq` | `Number` | int ≥ 1, required | Strictly increasing per match, **never resets** |
| `cycle` | `Number` | int ≥ 1, required | Demo loop iteration |
| `innings` | `Number` | enum `[1, 2]`, required | Current innings |
| `over` | `Number` | int `1..20`, required | 1-based over number for predictions (over 7 = `over: 7`) |
| `ballInOver` | `Number` | int `1..6`, required | Legal ball slot (for extras, the next legal slot index) |
| `label` | `String` | required | Cricket notation `${over - 1}.${ballInOver}` — e.g. 4th ball of over 7 is **`"6.4"`** |
| `scriptIndex` | `Number` | int ≥ 0, required | Position in deterministic script for restart recovery |
| `isLegal` | `Boolean` | required | `false` for `wide` and `no-ball` |
| `battingTeam` | `String` | required | Team short name |
| `bowlingTeam` | `String` | required | Team short name |
| `batter` | `String` | required | Striker name |
| `nonStriker` | `String` | required | Non-striker name |
| `bowler` | `String` | required | Bowler name |
| `runsOffBat` | `Number` | int `0..6`, required | Runs credited to batter |
| `extras` | `Object` | `{ type: 'none'\|'wide'\|'no-ball'\|'bye'\|'leg-bye', runs: Number }` | Delivery extras |
| `totalRuns` | `Number` | int ≥ 0, required | `runsOffBat + extras.runs` |
| `isWicket` | `Boolean` | required | Wicket flag |
| `wicketType` | `String \| null` | enum `['bowled','caught','lbw','run-out','stumped',null]` | Dismissal type |
| `dismissedPlayer` | `String \| null` | default `null` | Batter out |
| `fielder` | `String \| null` | default `null` | Catcher/run-out fielder if applicable |
| `moment` | `String` | enum `['none','four','six','wicket']`, required | UI celebration trigger |
| `factsHash` | `String` | 64-char hex, required | SHA-256 of canonical ball facts |
| `templateLine` | `String` | required | Instant factual template commentary line |
| `commentary` | `String` | required | Starts as `templateLine`; replaced with factual AI line |
| `commentaryStatus` | `String` | enum `['template','ai','failed']`, default `'template'` | Upgrade state |
| `createdAt` | `Date` | default `Date.now` | Delivery timestamp (used for 6 h TTL) |

- **Unique constraint:** `{ matchId: 1, seq: 1 }` (unique).
- **Indexes:**
  - `{ matchId: 1, cycle: 1, innings: 1, over: 1, seq: 1 }` — scoreboard derivation, prediction settlement, Ask queries.
  - `{ matchId: 1, factsHash: 1 }` — optional lookup for auditing cached lines.
  - `{ createdAt: 1 }` with **`expireAfterSeconds: 21600`** (~6 hours) — automatic deletion of old balls to bound MongoDB Atlas storage. *(See §6.5 & §8 for the documented retention limit on `since` replays.)*

### 2.4 `predictions` (`Prediction`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `matchId` | `String` | required | Match id |
| `cycle` | `Number` | int ≥ 1, required | Active cycle when submitted |
| `innings` | `Number` | enum `[1, 2]`, required | Target innings |
| `over` | `Number` | int `1..20`, required | Target unstarted over (1-based) |
| `userId` | `ObjectId` | ref `User`, required | Fan submitting prediction |
| `userName` | `String` | required | Denormalized for fast leaderboard reads |
| `bucket` | `String` | enum `['0-5','6-10','11+']`, required | Predicted runs range |
| `status` | `String` | enum `['pending','scored','void']`, default `'pending'` | `void` if target over is never bowled (all out / target chased) |
| `actualRuns` | `Number \| null` | default `null` | Total runs (incl. extras) scored in that over (`null` if `void`) |
| `actualBucket` | `String \| null` | enum `['0-5','6-10','11+',null]`, default `null` | Bucket of `actualRuns` (`null` if `void`) |
| `points` | `Number \| null` | enum `[10, 3, 0, null]`, default `null` | Exact `10`, neighbour `3`, miss `0`, `null` if `void` |
| `lockedAt` | `Date \| null` | default `null` | Set **before** first ball of target over is saved or broadcast |
| `scoredAt` | `Date \| null` | default `null` | Set when target over completes or is voided |
| `createdAt` | `Date` | default `Date.now` | Submission timestamp |

- **Unique constraint:** `{ matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 }` (unique — guarantees no double predictions even under concurrent requests).
- **Indexes:**
  - `{ matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 }` — fast settlement/voiding per over.
  - `{ matchId: 1, status: 1, userId: 1 }` — fast **cross-cycle** leaderboard aggregation (sums points across all cycles for `matchId`).

### 2.5 `chatmessages` (`ChatMessage`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `matchId` | `String` | required | Match id |
| `cycle` | `Number` | int ≥ 1, required | Active cycle |
| `userId` | `ObjectId` | ref `User`, required | Author |
| `userName` | `String` | required | Display snapshot |
| `text` | `String` | required, trim, 1–300 chars | Moderated message |
| `moderationSource` | `String` | enum `['word-list','llm','both','fallback']` | Audit trail of moderation path |
| `createdAt` | `Date` | default `Date.now` | Message timestamp |

- **Unique constraints:** none (beyond `_id`).
- **Indexes:**
  - `{ matchId: 1, createdAt: -1 }` — fetch recent match chat history quickly.
  - `{ userId: 1, createdAt: -1 }` — optional audit lookup.

### 2.6 `commentarycaches` (`CommentaryCache`)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `factsHash` | `String` | 64-char hex, required | Deterministic SHA-256 of canonical ball facts |
| `text` | `String` | required, max 220 chars | One-line strictly factual AI commentary (no invented shot direction/fielding/narrative) |
| `provider` | `String` | required | e.g. `'gemini'`, `'groq'`, `'mock'` |
| `model` | `String` | required | Exact model identifier |
| `createdAt` | `Date` | default `Date.now` | First generated timestamp |
| `lastUsedAt` | `Date` | default `Date.now` | Updated on cache hit |

- **Unique constraint:** `{ factsHash: 1 }` (unique — guarantees never paying/calling twice for the same ball facts).

### 2.7 `inningssummaries` (`InningsSummary`, for G2)
| Field | Type | Constraints / Default | Notes |
|---|---|---|---|
| `_id` | `ObjectId` | PK | Auto-generated |
| `matchId` | `String` | required | Match id |
| `cycle` | `Number` | int ≥ 1, required | Cycle number |
| `innings` | `Number` | enum `[1, 2]`, required | Completed innings |
| `highlights` | `String[]` | length 3, required | 3 concise strictly factual highlights |
| `snapshot` | `Object` | `{ runs, wickets, overs, runRate, topBatter, topBowler }` | Server-computed facts |
| `provider` | `String` | required | LLM provider or template fallback |
| `createdAt` | `Date` | default `Date.now` | Creation timestamp |

- **Unique constraint:** `{ matchId: 1, cycle: 1, innings: 1 }` (unique).

---

## 3. REST Endpoints

### 3.1 Required Contract Endpoints

| Method & Path | Auth | Role | Request | Success Response | Error Codes |
|---|---|---|---|---|---|
| `GET /api/health` | None | Public | — | `200` `{"status":"ok"}` | — |
| `POST /api/auth/signup` | None | Public | Body: `{email, password (min 6 chars), name}` (any client `role` field is stripped/ignored; role forced to `"fan"`) | `201` `{"token":"<jwt>","user":{"id","email","name","role":"fan"}}` | `400` validation error (invalid email / password < 6 chars), `409` email already exists |
| `POST /api/auth/login` | None | Public | Body: `{email, password}` | `200` `{"token":"<jwt>","user":{"id","email","name","role"}}` | `400` validation error, `401` invalid credentials |
| `GET /api/matches` | None | Public | — | `200` `{"matches":[{"matchId","title","teamA","teamB","status","currentCycle","lastSeq","scoreboard":{...}}]}` | `500` server error |
| `GET /api/matches/:id/balls?since=<seq>` | None | Public | Param: `id`; Query: `since` (optional int ≥ 0, default `0`) | `200` `{"balls":[{...ball,"type":"ball","seq":n,"label":"6.4"}],"oldestRetainedSeq":m,"truncated":false}` — returns all **retained** (last ~6 h) balls with `seq > since`, sorted ascending by `seq`. Note: balls older than ~6 h are pruned; `truncated: true` if `since < oldestRetainedSeq - 1`. | `400` invalid `since`, `404` match not found |
| `POST /api/matches/:id/predictions` | Bearer JWT | `fan` or `admin` | Param: `id`; Body: `{innings, over, bucket}` where `bucket ∈ {"0-5","6-10","11+"}` | `201` `{"prediction":{"id","matchId","cycle","innings","over","bucket","status":"pending","createdAt"}}` | `400` invalid body/bucket, `401` missing/bad token, `404` match not found, `409` duplicate prediction for over OR over already closed/locked OR not the next unstarted over |
| `GET /api/matches/:id/leaderboard` | None | Public | Param: `id` | `200` `{"matchId","scope":"all_cycles","leaderboard":[{"rank","userId","name","points","predictions","exactHits","nearHits"}]}` — totaled **across all cycles** (excludes `void` predictions) | `404` match not found |
| `POST /api/matches/:id/chat` | Bearer JWT | `fan` or `admin` | Param: `id`; Body: `{text}` (1–300 chars) | `201` `{"message":{"id","matchId","cycle","userId","userName","text","createdAt"}}` | `400` empty/too long, `401` missing/bad token, `404` match not found, `422` blocked by moderation (English or Hindi/Hinglish), `429` rate limit exceeded (>5 msgs / 10 s, includes `Retry-After`) |
| `POST /api/matches/:id/ask` | **Bearer JWT** | `fan` or `admin` | Param: `id`; Body: `{question}` (1–300 chars) | `200` `{"answer":"...","intent":"top_scorer\|...\|unknown","grounded":true\|false}` | `400` invalid/empty question, `401` missing/bad token (protects LLM quota), `404` match not found, `429` per-user ask limit exceeded |
| `POST /api/matches/:id/simulate` | Bearer JWT | `admin` only | Param: `id` | `200` `{"ball":{...,"type":"ball","seq":n,"label":"6.4"},"scoreboard":{...}}` | `401` missing/bad token, `403` role is not `admin`, `404` match not found, `409` tick already in flight (retryable) |

### 3.2 Small UI Helper Endpoints (Non-breaking additions)

| Method & Path | Auth | Role | Request | Success Response | Error Codes |
|---|---|---|---|---|---|
| `GET /api/auth/me` | Bearer JWT | `fan` or `admin` | — | `200` `{"user":{"id","email","name","role"}}` | `401` missing/bad token |
| `GET /api/matches/:id/state` | None | Public | Param: `id` | `200` `{"match":{...},"cycle","lastPublishedSeq","scoreboard":{...},"openPrediction":{"innings","over"},"summaries":[...]}` | `404` match not found |
| `GET /api/matches/:id/predictions/me` | Bearer JWT | `fan` or `admin` | Param: `id` | `200` `{"cycle","predictions":[...]}` (shows `pending`, `scored`, and `void` entries) | `401` missing/bad token, `404` match not found |
| `GET /api/matches/:id/chat?limit=50` | None | Public | Param: `id`; Query: `limit` (1–100, default 50) | `200` `{"messages":[...]}` | `400` invalid limit, `404` match not found |

**Error payload shape (all endpoints):**
`{"error":{"code":"VALIDATION_ERROR","message":"Human-readable reason"}}`

---

## 4. WebSocket Message Types

Endpoint: `WS /ws?matchId=<id>&since=<seq>` (native `ws` library — **not** Socket.IO).
- Invalid/missing `matchId` or negative/non-integer `since` → close with code `1008` (Policy Violation) and reason.
- If `since` is **omitted**, the server subscribes first (buffering live balls), sends a `scoreboard` snapshot using the **last published ball's `seq`** (NOT `match.lastSeq`!), flushes any newer buffered balls, and enters `LIVE` mode.
- If `since` is **provided** (including `since=0`), the server replays every retained ball (~6 h window) with `seq > since` in ascending batches before flushing live balls.

### 4.1 Server → Client

1. **`ball`** — core delivery event (sent immediately with factual template commentary; never waits for LLM):
```json
{
  "type": "ball",
  "matchId": "demo",
  "seq": 42,
  "cycle": 1,
  "innings": 1,
  "over": 7,
  "ballInOver": 4,
  "label": "6.4",
  "isLegal": true,
  "battingTeam": "MCH",
  "bowlingTeam": "BLR",
  "batter": "R. Verma",
  "nonStriker": "A. Nair",
  "bowler": "S. Iyer",
  "runsOffBat": 4,
  "extras": { "type": "none", "runs": 0 },
  "totalRuns": 4,
  "isWicket": false,
  "wicketType": null,
  "dismissedPlayer": null,
  "moment": "four",
  "templateLine": "6.4: S. Iyer to R. Verma, 4 runs (FOUR).",
  "commentary": "6.4: S. Iyer to R. Verma, 4 runs (FOUR).",
  "commentaryStatus": "template",
  "isReplay": false,
  "scoreboard": {
    "innings": 1,
    "battingTeam": "MCH",
    "runs": 58,
    "wickets": 2,
    "legalBalls": 40,
    "overs": "6.4",
    "runRate": 8.7,
    "target": null,
    "requiredRate": null,
    "overStrip": ["1", "0", "4", "4"]
  },
  "createdAt": "2026-12-21T08:10:02.500Z"
}
```

2. **`commentary`** — background AI upgrade pushed asynchronously for a previously broadcast `seq` (**strictly ball facts only** — no invented shot direction, fielding position, or match narrative):
```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 42,
  "cycle": 1,
  "text": "6.4: S. Iyer to R. Verma — 4 runs off the bat, boundary four.",
  "cached": true
}
```

3. **`replay_complete`** — marks transition from batched replay + buffer flush into steady live mode:
```json
{
  "type": "replay_complete",
  "matchId": "demo",
  "fromSeq": 38,
  "lastSeq": 42,
  "replayedCount": 4,
  "oldestRetainedSeq": 1,
  "truncated": false
}
```

4. **`scoreboard`** — initial snapshot sent when client connects without `since` (`lastSeq` is the **last published ball's `seq`**, never `match.lastSeq`):
```json
{
  "type": "scoreboard",
  "matchId": "demo",
  "cycle": 1,
  "lastSeq": 42,
  "scoreboard": {
    "innings": 1,
    "battingTeam": "MCH",
    "runs": 58,
    "wickets": 2,
    "legalBalls": 40,
    "overs": "6.4",
    "runRate": 8.7,
    "target": null,
    "requiredRate": null,
    "overStrip": ["1", "0", "4", "4"]
  },
  "openPrediction": { "innings": 1, "over": 8 }
}
```

5. **`prediction_locked`** — fired **when the over closes before its first delivery is saved/broadcast**:
```json
{
  "type": "prediction_locked",
  "matchId": "demo",
  "cycle": 1,
  "innings": 1,
  "over": 8,
  "lockedAt": "2026-12-21T08:10:07.450Z"
}
```

6. **`leaderboard`** — fired after an over finishes (or unbowled overs are voided); totals span **all cycles**:
```json
{
  "type": "leaderboard",
  "matchId": "demo",
  "scope": "all_cycles",
  "settledOver": {
    "cycle": 1,
    "innings": 1,
    "over": 7,
    "actualRuns": 12,
    "actualBucket": "11+"
  },
  "leaderboard": [
    { "rank": 1, "userId": "67...", "name": "Priya", "points": 20, "predictions": 2, "exactHits": 2, "nearHits": 0 }
  ]
}
```

7. **`chat`** — moderated live chat message broadcast to the match room:
```json
{
  "type": "chat",
  "matchId": "demo",
  "id": "67...",
  "userId": "67...",
  "userName": "Aarav",
  "text": "Clean strike from Verma!",
  "createdAt": "2026-12-21T08:10:04.100Z"
}
```

8. **`innings_summary`** (G2) — pushed asynchronously when an innings concludes (**strictly computed facts only**, no invented narrative):
```json
{
  "type": "innings_summary",
  "matchId": "demo",
  "cycle": 1,
  "innings": 1,
  "highlights": [
    "MCH finished at 168/6 in 20.0 overs (RR 8.40).",
    "R. Verma scored 54 runs off 36 balls.",
    "S. Iyer took 3/28 in 4.0 overs."
  ],
  "snapshot": { "runs": 168, "wickets": 6, "overs": "20.0", "runRate": 8.4 }
}
```

9. **`cycle_started`** — emitted when the `demo` match loops smoothly into the next cycle:
```json
{
  "type": "cycle_started",
  "matchId": "demo",
  "cycle": 2,
  "firstSeq": 248
}
```

10. **`pong`** & **`error`**:
```json
{ "type": "pong", "ts": "2026-12-21T08:10:10.000Z" }
```
```json
{ "type": "error", "code": "BAD_MESSAGE", "message": "Expected JSON payload" }
```

### 4.2 Client → Server
- Optional application heartbeat: `{"type":"ping"}` → server replies `{"type":"pong", ...}` (in addition to RFC 6455 protocol ping/pong every 25 s to prune dead sockets).
- All mutations (predict, chat, ask, simulate) go through authenticated REST endpoints so HTTP status codes (`401`, `403`, `422`, `429`) and validation remain consistent.

---

## 5. Replay-Then-Live Design

```text
Client reconnects with ?matchId=demo&since=10
  │
  ▼
[1] Subscribe to live bus room (state = REPLAYING, buffer = [])
  │
  ├── Live ball #12 arrives DURING DB read ──► pushed to socket.buffer (NOT sent yet!)
  │
[2] Batch loop: Ball.find({ matchId: "demo", seq: { $gt: cursor } })
  │               .sort({ seq: 1 }).limit(BATCH_SIZE).lean()
  │   returns [#11, #12]
  ▼
[3] Send DB batch rows in order: #11 (lastSent=11), #12 (lastSent=12)
    (repeat until batch.length < BATCH_SIZE)
[4] Flush buffer sorted by seq:
      #12 has seq <= lastSent (12) ──► DROPPED (duplicate!)
      (if #13 was buffered: #13 > 12 ──► SENT, lastSent=13)
[5] Switch state = LIVE, emit replay_complete { fromSeq: 10, lastSeq: 12, replayedCount: 2, ... }
```

### Numbered Steps (Server)
1. Parse and validate `matchId` and optional `since` on WS upgrade/connection; confirm match exists (else close `1008`).
2. Create per-connection state: `{ mode: 'REPLAYING', buffer: [], lastSentSeq: since ?? -1, maxBuffer: 500 }`.
3. **Subscribe to the room's live event bus FIRST** before any `await` database call.
4. **If `since` is omitted:**
   - Do **NOT** read `match.lastSeq` as the watermark — `match.lastSeq` is incremented *before* the ball document is saved, so an in-flight ball could be silently dropped!
   - Instead, read the **last published ball's `seq`** (`lastPublishedSeq` tracked in memory after each publish, reconciled on startup from `Ball.findOne({ matchId }).sort({ seq: -1 }).lean()`) along with the current scoreboard snapshot.
   - Set `lastSentSeq = lastPublishedSeq`, send the `scoreboard` snapshot (with `lastSeq: lastPublishedSeq`), then jump to Step 8 to synchronously flush any live balls that arrived into `buffer` with `seq > lastSentSeq` and switch to `LIVE`.
5. **If `since` is provided** (including `since=0`):
   - While `mode === 'REPLAYING'`, every live `ball` arriving from the bus is pushed to `buffer` (never sent directly, preventing out-of-order delivery). If `buffer.length > maxBuffer`, close with `1011` (try again) so a stalled client cannot exhaust server RAM.
   - Check `oldestBall = await Ball.findOne({ matchId }).sort({ seq: 1 }).select({ seq: 1 }).lean()` to compute `oldestRetainedSeq` and `truncated = oldestBall ? since < oldestBall.seq - 1 : false`.
   - Read and send retained balls in **batches** (`BATCH_SIZE = 200`): loop with `cursor = since`, querying `Ball.find({ matchId, seq: { $gt: cursor } }).sort({ seq: 1 }).limit(BATCH_SIZE).lean()`.
   - Verify socket is still `OPEN` before each batch; if closed, unsubscribe and exit cleanly.
   - For each ball in the batch where `seq > lastSentSeq`, send it with `isReplay: true`, update `lastSentSeq = ball.seq`, and advance `cursor = ball.seq`. Repeat until `batch.length < BATCH_SIZE`.
   - **Documented retention limit:** because `balls` keeps ~6 hours of deliveries, a `since` older than `oldestRetainedSeq - 1` replays all still-retained balls and reports `truncated: true` + `oldestRetainedSeq` in `replay_complete`.
6. (Reserved for socket-open cleanup on error paths: always unsubscribe inside `finally`.)
7. Once replay batches finish, hold the remaining buffered items for synchronous drain.
8. Synchronously (no `await` inside this block) sort `buffer` by `seq` ascending. For each buffered ball, if `seq > lastSentSeq`, send it with `isReplay: false` and update `lastSentSeq = ball.seq`; otherwise **drop it as a duplicate**.
9. Clear `buffer`, switch `mode = 'LIVE'`, flush any buffered non-ball events, and (when `since` was provided) send `{"type":"replay_complete","matchId":...,"fromSeq":since,"lastSeq":lastSentSeq,"replayedCount":count,"oldestRetainedSeq":...,"truncated":...}`.
10. In `LIVE` mode, every published `ball` passes one final guard: `if (ball.seq > lastSentSeq) { send(ball); lastSentSeq = ball.seq; }`.
11. Heartbeat pings run every 25 s; unresponsive sockets are terminated and unsubscribed to prevent leaks.

### Why Nothing Is Lost or Duplicated
- **Not lost:** Subscribing to the live bus *before* querying MongoDB guarantees any ball published during the query/snapshot window is captured in `buffer` (and/or returned by the DB query). Using the **last published ball's `seq`** instead of `match.lastSeq` prevents skipping an in-flight ball that was `$inc`'d but not yet saved/published.
- **Not out of order:** Batched replay rows are drained strictly before `buffer`, both in ascending `seq`.
- **Not duplicated:** `lastSentSeq` acts as a monotonic watermark across replay, buffer flush, and live mode. Any ball seen in both DB replay and `buffer` fails `seq > lastSentSeq` and is dropped.

### Client-Side Safety Net (`wsClient.ts`)
1. Track `lastSeq` in memory (initialized from `/api/matches/:id/state` `lastPublishedSeq`).
2. Drop any incoming `ball` where `msg.seq <= lastSeq`.
3. On unexpected close/error, show `reconnecting` banner and reconnect to `/ws?matchId=<id>&since=${lastSeq}` using exponential backoff + jitter (`0.5 s → 1 s → 2 s → 4 s → max 10 s`).
4. When `commentary` arrives for an existing `seq` in local state, replace that ball's `commentary` text in place without changing order.

---

## 6. Simulator Design

### 6.1 Seeded T20 Script (`server/src/domain/t20Script.ts`)
- Uses a fixed-seed deterministic PRNG (e.g. Mulberry32) to generate a complete 2-innings T20 match (`oversLimit = 20`, 11 players per side, fictional teams: **Mumbai Challengers (MCH)** vs **Bengaluru Royals (BLR)**).
- Delivery outcome weights are tuned for realistic T20 scoring and good prediction spread across `0-5`, `6-10`, and `11+`:
  - Dot `0` (~34%), `1` (~35%), `2` (~9%), `3` (~1%), `4` (~11%), `6` (~5%), Wicket (~4%).
  - Extras occur on separate rolls: Wide (~3%, 1 extra run, **illegal**), No-ball (~1%, 1 extra run + optional bat runs, **illegal**), Bye/Leg-bye (~1%, legal).
- Strike rotates on odd runs off bat (or byes/leg-byes) and at the end of every over. Bowlers rotate without bowling consecutive overs (max 4 overs each).
- Innings 1 ends at 20.0 overs or 10 wickets. Innings 2 ends at 20.0 overs, 10 wickets, or immediately when `innings2Runs > innings1Runs` (target chased).
- Because the entire script is deterministic, every ball's `factsHash` is identical on every cycle → after Cycle 1 (or ahead-of-time batch warm-up), AI commentary hits `commentarycaches` ~100% of the time with zero redundant LLM calls.

### 6.2 `cycle`, `innings`, `over`, `legalBalls`, `label`, and `seq`
- **`seq`**: Per-match strictly increasing integer (`1, 2, 3, ...`), **never resets** when the demo loops into a new cycle or when 6 h TTL prunes old balls. Allocated atomically via `Match.findOneAndUpdate({ matchId }, { $inc: { lastSeq: 1 } }, { returnDocument: 'after' })`.
- **`cycle`**: Starts at `1`. When the last ball of Innings 2 finishes the match, the very next tick (2.5 s later, **no pause**) increments `currentCycle` by 1, resets `scriptCursor = 0`, `currentInnings = 1`, `closedThroughOver = 0`, emits `cycle_started`, and bowls Cycle `n+1`, Innings `1`, Over `1`, Ball `1` (`label: "0.1"`).
- **`innings`**: `1` or `2`. Transition from Innings 1 → Innings 2 happens on the very next tick (2.5 s later, **no pause**), resetting `closedThroughOver = 0`.
- **`legalBalls`, `over`, & cricket `label`**:
  - Only deliveries with `isLegal === true` increment `legalBallsInInnings` and `legalBallsInOver`.
  - Wides and no-balls **do** get their own `seq`, **do** add runs to the score and current over total, and **do** appear on the over strip (`Wd`, `Nb`), but do **not** advance the over count or legal ball count.
  - Display overs string computed purely on the server as `${Math.floor(legalBalls / 6)}.${legalBalls % 6}` (e.g. `12` legal balls → `"2.0"`, `13` → `"2.1"`).
  - Cricket ball label uses `${over - 1}.${ballInOver}` — e.g. the 4th ball of over 7 (`over: 7, ballInOver: 4`) is **`"6.4"`**, NOT `"7.4"`.
- **Scoping:** Scoreboard and "Ask the match" refer to `currentCycle`. The **leaderboard totals across all cycles** so looping every ~10–15 minutes never wipes fans' points.

### 6.3 Tick Execution & Non-Blocking Flow
- Cadence: `SIM_INTERVAL_MS = 2500` (configurable, defaults to 2.5 s; satisfies `SPEC.md`'s ≤ 3 s rule).
- Scheduled with chained `setTimeout` after each tick completes (never overlapping `setInterval`).
- Guarded by a single-flight mutex (`tickInFlight`) shared between the background timer and admin `POST /api/matches/:id/simulate`, ensuring strict sequential ordering.
- Per-tick steps:
  1. Generate next ball facts from the deterministic script at `scriptCursor` (handling cycle/innings rollover with no pause).
  2. **If this is the first delivery of over `k` (even a wide or no-ball): synchronously close over `k` in server state BEFORE saving or broadcasting the ball** — update `Match.closedInnings = innings`, `Match.closedThroughOver = k`, set `lockedAt = now` on pending predictions for `(matchId, cycle, innings, k)`, and emit `prediction_locked`. No `POST /predictions` request can race in after the ball begins.
  3. Atomically allocate `seq` via `$inc` on `Match.lastSeq`.
  4. Build cricket `label` (`6.4`), `factsHash`, and instant factual `templateLine`; persist `Ball` doc with `commentary = templateLine`, `commentaryStatus = 'template'`.
  5. Update `Match` cursor (`currentCycle`, `currentInnings`, `scriptCursor`, `updatedAt`).
  6. Compute updated current-cycle scoreboard via server pure `deriveScoreboard(cycleBalls)`.
  7. Advance in-memory `lastPublishedSeq = ball.seq` and **immediately publish `ball` message** to the WS bus (never waits for the LLM!).
  8. Post-publish work (non-blocking for ball delivery):
     - If over `k` completed (6th legal ball or innings ended): settle pending predictions for over `k` idempotently (`status: 'scored'`, exact `10` / neighbour `3` / miss `0`) and emit cross-cycle `leaderboard`.
     - If the innings ended early (all out or target chased): mark any predictions for unbowled overs (`over > k`) in that innings as **`status: 'void'`** (`actualRuns: null`, `actualBucket: null`, `points: null`).
     - If innings ended: generate/broadcast G2 `innings_summary` (strictly factual).
     - Look up `factsHash` in `commentarycaches`: if hit, update ball & immediately push `commentary`; if miss, enqueue for rate-limited background LLM generation and push `commentary` when ready.

### 6.4 Restart Recovery
On server boot (before starting the timer loop):
1. Ensure `demo` document exists in `matches` (upsert if missing).
2. Query `lastBall = await Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).lean()`.
3. Reconcile `lastSeq = Math.max(match.lastSeq, lastBall?.seq ?? 0)` and set in-memory **`lastPublishedSeq = lastBall?.seq ?? match.lastSeq`** (preserving monotonic `seq` even if all old balls expired after 6 h).
4. If `lastBall` exists, restore `currentCycle`, `currentInnings`, `closedThroughOver`, and `scriptCursor = lastBall.scriptIndex + 1` (rolling over to next cycle/innings if `lastBall` closed the innings/match), and persist the reconciled `Match` state.
5. Re-run idempotent prediction settlement for any completed overs still `pending` in `currentCycle` and void predictions for unbowled overs if an innings ended early (self-heals crashes mid-settlement).
6. Start the 2.5 s loop from `seq = lastSeq + 1`. Zero `seq` resets, zero duplicate balls, zero lost progress.

### 6.5 Database Growth & Retention Policy
- At 1 ball / 2.5 s, the demo creates ~1,440 balls/hour (~8,640 balls in 6 hours, ~7–10 MB).
- `balls` carries a MongoDB TTL index on `createdAt` with `expireAfterSeconds: 21600` (**~6 hours**; configurable via `BALL_RETENTION_HOURS`).
- **Known documented limit:** `GET /api/matches/:id/balls?since=<seq>` and `WS /ws?since=<seq>` return every **retained** ball after `seq` within the ~6-hour window, sent in batches (`BATCH_SIZE = 200` for WS replay). Requests with a `since` older than the oldest retained ball return from `oldestRetainedSeq` onward with `truncated: true`.
- `matches.lastSeq`, `commentarycaches`, `users`, `predictions`, and `chatmessages` are **not** deleted by the `balls` TTL.

---

## 7. Requirements & Evaluation Traceability

### Phases (build one at a time, wait for "next")
1. **Phase 1 — Skeleton + live deploy:** workspace, TS, Vitest, Express serving `/api/health`, client shell with tokens & fonts, MongoDB connection, `.env.example`, `docs/WALKTHROUGH.md`, first live deployment.
2. **Phase 2 — Auth (`M1`):** User model, bcrypt hashing, 6-char min password, JWT Bearer auth, env-seeded admin, server-side roles, signup/login/me routes.
3. **Phase 3 — Balls & simulator (`M2`):** Match/Ball models (with 6 h TTL index), pure server scoreboard, seeded T20 script, cricket `label` (`6.4`), atomic simulator + restart recovery, REST reads & admin simulate.
4. **Phase 4 — Realtime + load test on the live URL (`M3`):** raw `ws` hub, `lastPublishedSeq` watermark when `since` omitted, batched replay-then-live buffering/dedup, heartbeat, 50-client `< 1 s` load test runnable locally and against the live URL.
5. **Phase 5 — UI (`M7`):** full "scorebook that wakes up" responsive UI (360 px mobile sticky score + bottom tabs, desktop 2-col, OverStrip, 4/6/W colour flood + word badge + vibration toggle, reduced-motion, `aria-live="polite"`, keyboard focus, loading/empty/error/reconnecting states) rendering the server-sent `scoreboard`.
6. **Phase 6 — Predictions (`M4`):** Prediction model (`pending | scored | void`), unique index, synchronous over close before first ball saved/broadcast, early-innings `void`ing, scoring (`10`/`3`/`0`), cross-cycle leaderboard, PredictionsPanel UI.
7. **Phase 7 — Chat (`M5`):** ChatMessage model, per-user 5/10 s sliding-window rate limit (`429`), English + Hindi/Hinglish word-list + LLM moderation with timeout fallback (`422`), WS `chat`, ChatPanel UI.
8. **Phase 8 — AI (`M6`):** `LLMProvider` interface + HTTP/mock providers, CommentaryCache (SHA-256 + batch pre-warm), strictly factual non-blocking commentary push, Bearer-gated `POST /api/matches/:id/ask` intent router + template answers + refusals, AskPanel UI.
9. **Phase 9 — Hardening + extras (`G1`, `G2`, optional bonus):** security/rate-limit/error audit, `G2` strictly factual 3-highlight innings summary, `G1` Redis pub/sub hub adapter (only after approving `ioredis` dependency) + 2-instance fan-out test, optional bonus items if requested.
10. **Phase 10 — Final check:** full automated test pass, live URL smoke & 50-client check, mobile/desktop a11y pass, `docs/WALKTHROUGH.md` review, clean git history & README.

### Mapping Table

| Req / Eval Row | Pts | Phase | Verification / Test |
|---|---|---|---|
| **M1** Auth and roles | — | Phase 2 | `auth.test.ts`: signup/login return `{token,user}`, 6-char min password accepted, bcrypt hash stored, client `role:"admin"` ignored → `fan`, `401` missing/bad token, `403` fan calling `/simulate`, admin succeeds |
| **M2** Live feed & scorecard | — | Phase 3 | `scoreboard.test.ts`, `matches.test.ts`, `simulator.test.ts`: wides/no-balls add runs without legal ball increment, exact overs/RR math, `6.4` labels, unique `(matchId, seq)`, `seq` never resets on loop or 6 h TTL prune, restart recovery, ordered `balls?since=` with retention metadata |
| **M3** Realtime & replay | — | Phase 4 | `wsReplay.test.ts`, `wsLoad50.test.ts`: raw `ws` batched replay in order before live, mid-replay ball not lost/duplicated, omitted `since` uses `lastPublishedSeq` (not `match.lastSeq`), reconnect catch-up, 50 clients `< 1 s` on live URL |
| **M4** Predictions & leaderboard | — | Phase 6 | `predictions.test.ts`: next unstarted over only, over closed **before** first ball saved/broadcast, unbowled overs marked `void`, unique index rejects duplicates (`409`), scoring `10`/`3`/`0`, leaderboard totals across cycles |
| **M5** Fan chat | — | Phase 7 | `chatModeration.test.ts`: realtime WS fan-out, 6th message in 10 s → `429`, English & Hindi/Hinglish abuse → `422`, LLM timeout falls back to word list |
| **M6** AI commentary & Ask | — | Phase 8 | `commentaryCache.test.ts`, `askGuardrails.test.ts`: non-blocking broadcast, SHA-256 cache hit skips LLM, facts-only output (no invented direction/fielding/narrative), `/ask` requires Bearer auth (`401`), DB template answers & polite refusals |
| **M7** Product quality | — | Phase 5 | Manual + UI checks at 360 px mobile & desktop: renders server-sent `scoreboard`, sticky score, bottom tabs, OverStrip, 4/6/W flood + word label + reduced-motion, `aria-live="polite"`, keyboard focus, loading/empty/error/reconnecting states |
| **G1** Redis pub/sub scaling | — | Phase 9 | `redisScaling.test.ts`: two hub instances share ball broadcasts across Redis pub/sub channel (after Redis dependency approval) |
| **G2** AI innings summary | — | Phase 9 | `inningsSummary.test.ts`: 3 strictly factual highlights generated once per `(matchId, cycle, innings)` from computed stats, broadcast via `innings_summary` |
| **Eval:** Auth and roles | 10 | Phase 2 | `auth.test.ts` + live Bearer auth check |
| **Eval:** Live feed and data model | 12 | Phase 3 | `scoreboard.test.ts` + `matches.test.ts` + `simulator.test.ts` |
| **Eval:** Realtime | 20 | Phase 4 | `wsLoad50.test.ts` (50 clients, `< 1 s`, live URL) + `wsReplay.test.ts` |
| **Eval:** Predictions and leaderboard | 15 | Phase 6 | `predictions.test.ts` |
| **Eval:** Fan chat | 10 | Phase 7 | `chatModeration.test.ts` |
| **Eval:** AI features | 18 | Phase 8 | `commentaryCache.test.ts` + `askGuardrails.test.ts` |
| **Eval:** Engineering | 15 | All (esp. 1, 5, 9, 10) | Contract tests, unit tests, `docs/PLAN.md`, `docs/WALKTHROUGH.md`, clean commits, UX, single-service live deploy |
| **Eval:** Bonus | +30 | Phase 9 (optional) | Out of core scope unless requested (e.g. offline scorecard PWA, push wickets, voice Ask) |

---

## 8. Ambiguities in `SPEC.md` & Top 5 Risks

### Ambiguities & Resolved Decisions

1. **Over numbering & ball labels (`0`-based vs `1`-based)**
   - *Decision:* Predictions and `ball.over` use **1-based** over numbers (`1..20`) so "predict over 5" maps cleanly to `{ over: 5 }`. Human-facing ball labels and scoreboard overs use **cricket notation** (`${over - 1}.${ballInOver}`): the 4th ball of over 7 is **`6.4`**, not `7.4`.
2. **Behavior of `WS /ws?matchId=<id>` when `since` is omitted**
   - *Decision:* Subscribe to the live room FIRST (buffering live balls), send a `scoreboard` snapshot using the **last published ball's `seq`** (`lastPublishedSeq`, **never** `match.lastSeq` because `match.lastSeq` is incremented before the ball is saved), flush any buffered balls with `seq > lastPublishedSeq`, and switch to `LIVE`. Explicit `?since=0` replays all retained balls with `seq > 0` in batches.
3. **Replay scope & retention limit across demo `cycle` loops**
   - *Decision:* `GET /api/matches/:id/balls?since=<seq>` and `WS ?since=<seq>` return all **retained** balls (last **~6 hours**) with `seq > since` across cycles, batched (`BATCH_SIZE = 200` on WS). Requests older than the retention window return from `oldestRetainedSeq` with `truncated: true`. `matches.lastSeq` never resets.
4. **Auth requirement on `POST /api/matches/:id/ask` and read endpoints**
   - *Decision:* `GET` routes (`/health`, `/matches`, `/balls`, `/state`, `/leaderboard`, `/chat`) are public for instant viewing. Mutations (`predictions`, `chat`, `simulate`) **and `POST /api/matches/:id/ask`** require Bearer auth (`simulate` requires `admin`) to protect the LLM quota. `/ask` also enforces a per-user rate limit.
5. **Over locking timing & unbowled overs**
   - *Decision:* Predictions are allowed only for the single next unstarted over. The server **closes the over in state BEFORE its first delivery (even a wide or no-ball) is saved or broadcast** — never in a background task. If an innings ends early (all out or target chased), any predictions on unbowled overs are marked **`status: "void"`** (`points: null`).
6. **Leaderboard across cycles**
   - *Decision:* The leaderboard **totals points across all cycles** for `matchId` so demo loops (~every 10–15 min) never wipe fans' earned points. Scoreboard and "Ask the match" remain scoped to `currentCycle`.
7. **Password minimum & client sending `role: "admin"`**
   - *Decision:* Password minimum is **6 characters** so simple test accounts work. Signup strips/ignores any `role` field via Zod and always persists `role: 'fan'` (`201`). Only env-seeded credentials become `admin`.
8. **Non-contiguous `seq` values after a rare write error**
   - *Decision:* Because `seq` is allocated with atomic `$inc` before `Ball.insert`, a failed insert could leave a gap. `SPEC.md` requires strictly increasing unique integers, not contiguity — gaps are safe and prevent duplicate `seq` collisions.
9. **Moderation behavior if the LLM times out or errors**
   - *Decision:* Run the deterministic English + Hindi/Hinglish word/pattern list first (instant `422` on match). If clean, call the LLM with a ~2.5 s timeout; on LLM flag return `422`; on LLM timeout/error fall back to the word list result and log `moderationSource: 'fallback'` (matches `AGENTS.md`).
10. **Single scoreboard implementation & strictly grounded AI output**
    - *Decision:* Only the server derives the scoreboard (`server/src/domain/scoreboard.ts`); the client has **no** duplicate scoreboard reducer and simply renders the `scoreboard` object sent by the server. AI commentary and innings summaries must contain **only facts present in the ball/match data** — no invented shot direction, fielding positions, or match narrative.

### Top 5 Risks & Mitigations

1. **Cloud DB / free-tier host latency breaking `< 1 s` fan-out or replay**
   - *Mitigation:* Deploy early (Phase 1) and run the 50-client `< 1 s` load test against the **live URL** (Phase 4). Broadcast straight from memory right after saving the ball, pre-serialize JSON once per ball, co-locate app and Atlas region, keep Mongoose pooling, and index all hot queries.
2. **LLM rate limits, slowness, or hallucinated details**
   - *Mitigation:* Broadcast balls immediately with a factual template line; cache AI commentary by deterministic SHA-256 `factsHash` (seeded script hits ~100% cache after Cycle 1); batch pre-warm uncached balls within provider RPM limits; enforce strict prompts forbidding invented shot directions, fielding positions, or narrative; gate `/ask` behind Bearer auth; and route `/ask` through allow-listed DB queries + templates only.
3. **Concurrency / race conditions (`seq`, replay watermark, double predictions, simulator ticks)**
   - *Mitigation:* Atomic `$inc` for `lastSeq`, `lastPublishedSeq` (never `match.lastSeq`) as omitted-`since` WS watermark, synchronous over-closing before first ball save/broadcast, unique Mongo indexes `(matchId, seq)` and `(matchId, cycle, innings, over, userId)`, single-flight mutex sharing timer + admin `simulate`, and subscribe-buffer-replay-flush-dedup on WS connect.
4. **Unbounded `balls` growth & oversized `since=0` replays**
   - *Mitigation:* ~6-hour MongoDB TTL index (`expireAfterSeconds: 21600`, ~8,640 balls / ~7–10 MB) keeps Atlas free-tier storage flat, while `matches.lastSeq` persists forever. WS replays read and stream in batches of 200 balls; documented limit marks older `since` queries as `truncated: true`.
5. **What breaks first at 100,000 fans (interview walkthrough topic)**
   - *Mitigation:* One Node process breaks first on open sockets/RAM, single-core JSON fan-out, and per-user in-memory rate-limit state — plus MongoDB write/read contention if clients hit REST simultaneously. Current build pre-serializes each WS payload once and keeps `ws/bus.ts` swappable for Redis pub/sub (G1) to scale horizontally behind a load balancer, paired with read replicas / edge caching for static state.
