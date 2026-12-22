import { Router } from 'express';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { getBallsSince, getMatchState, listMatches } from '../services/matchService.js';
import type { MatchSimulator } from '../services/simulator.js';

export interface MatchesRouterOptions {
  jwtSecret: string;
  simulators: Map<string, MatchSimulator>;
}

function parseSinceQuery(raw: unknown): number {
  if (raw === undefined || raw === '') {
    return 0;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new HttpError(400, 'INVALID_SINCE', 'Query parameter "since" must be a non-negative integer.');
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value)) {
    throw new HttpError(400, 'INVALID_SINCE', 'Query parameter "since" is out of range.');
  }
  return value;
}

export function createMatchesRouter(options: MatchesRouterOptions): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);

  router.get('/', async (_req, res, next) => {
    try {
      const matches = await listMatches();
      res.status(200).json({ matches });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/state', async (req, res, next) => {
    try {
      const matchId = req.params.id.trim();
      const state = await getMatchState(matchId);
      res.status(200).json(state);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id.trim();
      const since = parseSinceQuery(req.query.since);
      const result = await getBallsSince(matchId, since);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const matchId = String(req.params.id).trim();
        const simulator = options.simulators.get(matchId);
        if (!simulator) {
          throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
        }
        const result = await simulator.simulateTick();
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
