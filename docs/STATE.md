# Krikbuzz Live — Build State

## What Exists (Phases 1–3)
- Root npm workspace (`client/`, `server/`), strict TS (`tsconfig.base.json`), `.gitignore`, `.env.example`, `README.md`, `docs/PLAN.md`, `docs/WALKTHROUGH.md`.
- `server`: Express 5 app factory (`app.ts`), Zod env validation (`config/env.ts`), MongoDB connection (`config/db.ts`), central error handler (`middleware/errorHandler.ts`).
- Auth (`Phase 2`): `User` model, bcrypt + JWT (`services/authService.ts`), `requireAuth`/`requireRole` (`middleware/auth.ts`), sliding-window `rateLimit.ts`, `/api/auth/{signup,login,me}`.
- Data & Simulator (`Phase 3`): `Match`, `Ball` (6h TTL, `6.4` labels), stub models (`Prediction`, `ChatMessage`, `CommentaryCache`, `InningsSummary`), pure `deriveScoreboard`, deterministic `t20Script.ts`.
- `MatchSimulator` (`services/simulator.ts`): chained planned-start scheduling (no drift), single-flight mutex, atomic `seq`, restart recovery, `InProcessBus` (`ws/bus.ts`), `closeOverBeforeBall` hook.
- Match REST (`routes/matches.ts`): `GET /api/matches`, `/:id/state`, `/:id/balls?since=` (`oldestRetainedSeq`, `truncated`), admin `POST /:id/simulate`.
- `client`: Phase 1 shell (`App.tsx`, `tokens.css`, `global.css`) checking `/api/health` and `/ws` echo.
- Tests: 5 files, 23/23 passing with `mongodb-memory-server` 7.0.14.

## Checklist
- [x] PART 1: WebSocket hub (Phase 4)
- [x] PART 2: Predictions and leaderboard (Phase 6)
- [x] PART 3: Chat (Phase 7)
- [x] PART 4: AI (Phase 8)
- [x] PART 5: Design system and match screen (Phase 5)
- [x] PART 6: Feature panels
- [x] PART 7: Hardening
- [x] PART 8: Extras (G2 + PWA)

## Notes & Decisions
- `mongodb-memory-server` pinned to `7.0.14` in `testDb.ts` (8.3.16 fails with Windows DLL exit code 3221225785).
