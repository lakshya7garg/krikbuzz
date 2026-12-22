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
