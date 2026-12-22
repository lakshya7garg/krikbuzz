import { Router } from 'express';
import { z } from 'zod';
import { createRequireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  getLeaderboard,
  getMyPredictions,
  submitPrediction,
} from '../services/predictionService.js';

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export interface PredictionsRouterOptions {
  jwtSecret: string;
}

export function createPredictionsRouter(options: PredictionsRouterOptions): Router {
  const router = Router({ mergeParams: true });
  const requireAuth = createRequireAuth(options.jwtSecret);

  router.post(
    '/:id/predictions',
    requireAuth,
    validateBody(predictionSchema),
    async (req, res, next) => {
      try {
        const matchId = String(req.params.id).trim();
        const prediction = await submitPrediction({
          matchId,
          userId: req.user!.id,
          innings: req.body.innings,
          over: req.body.over,
          bucket: req.body.bucket,
        });
        res.status(201).json({ prediction });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = String(req.params.id).trim();
      const leaderboard = await getLeaderboard(matchId);
      res.status(200).json({
        matchId,
        scope: 'all_cycles',
        leaderboard,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
    try {
      const matchId = String(req.params.id).trim();
      const result = await getMyPredictions(matchId, req.user!.id);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
