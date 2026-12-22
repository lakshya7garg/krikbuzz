# Krikbuzz Live

Real-time cricket match centre with ball-by-ball updates, predictions, fan chat, and grounded AI features.

- Spec: [SPEC.md](./SPEC.md)
- Architecture plan: [docs/PLAN.md](./docs/PLAN.md)
- Interview walkthrough: [docs/WALKTHROUGH.md](./docs/WALKTHROUGH.md)

## Local Setup

Requirements: **Node.js 20+**, **npm 10+**, and a **MongoDB** URI (MongoDB Atlas M0 free tier works).

1. Install dependencies from the repository root:
   ```bash
   npm install
   ```

2. Create a local `.env` from the template (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
   Fill in `MONGODB_URI`. `LLM_API_KEY` and `REDIS_URL` are optional in Phase 1.

3. Build both `client/` and `server/`:
   ```bash
   npm run build
   ```

4. Start the single Express service (serves `/api`, `/ws`, and `client/dist`):
   ```bash
   npm start
   ```
   Open `http://localhost:3000`.

### Development Mode

Run the server and Vite client in two terminals:
```bash
npm run dev         # Express + WS on http://localhost:3000 (watch mode)
npm run dev:client  # Vite dev server on http://localhost:5173 (proxies /api and /ws)
```

### Root Scripts
| Script | What it does |
|---|---|
| `npm run dev` | Starts `server` in watch mode with `tsx` |
| `npm run dev:client` | Starts `client` Vite dev server with `/api` and `/ws` proxy |
| `npm run build` | Builds `client/dist` and compiles `server/dist` |
| `npm start` | Runs `node server/dist/index.js` (single deployed service) |
| `npm test` | Runs Vitest test suite |
| `npm run typecheck` | Typechecks both `client` and `server` |

## Current Endpoints (Phase 1)
- `GET /api/health` → `{"status":"ok"}`
- `WS /ws?matchId=<id>&since=<seq>` → echo mode for deployment verification
- Any other non-API `GET` route → serves `client/dist/index.html`
