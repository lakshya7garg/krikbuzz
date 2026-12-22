import { Router } from 'express';
import { z } from 'zod';
import { createRequireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { askMatch } from '../services/askService.js';
import type { LLMProvider } from '../services/llm/provider.js';

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Question cannot be empty')
    .max(300, 'Question max 300 characters'),
});

export interface AskRouterOptions {
  jwtSecret: string;
  llm: LLMProvider;
  hasLlmKey: boolean;
  rateLimitMax?: number;
}

export function createAskRouter(options: AskRouterOptions): Router {
  const router = Router({ mergeParams: true });
  const requireAuth = createRequireAuth(options.jwtSecret);
  const askLimiter = createRateLimiter({
    windowMs: 60_000,
    max: options.rateLimitMax ?? 15,
    keyFn: (req) => `ask:${req.user?.id ?? req.ip}`,
    code: 'ASK_RATE_LIMITED',
    message: 'Too many Ask the match requests. Please wait a minute.',
  });

  router.post(
    '/:id/ask',
    requireAuth,
    askLimiter,
    validateBody(askBodySchema),
    async (req, res, next) => {
      try {
        const matchId = String(req.params.id).trim();
        const result = await askMatch(
          matchId,
          req.body.question,
          options.llm,
          options.hasLlmKey,
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
