import { Router } from 'express';
import { z } from 'zod';
import { createRequireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { getRecentChat, postChatMessage } from '../services/chatService.js';
import type { LLMProvider } from '../services/llm/provider.js';
import type { MatchBus } from '../ws/bus.js';

const chatBodySchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(300, 'Message max 300 characters'),
});

export interface ChatRouterOptions {
  jwtSecret: string;
  bus: MatchBus;
  llm?: LLMProvider;
  hasLlmKey?: boolean;
}

export function createChatRouter(options: ChatRouterOptions): Router {
  const router = Router({ mergeParams: true });
  const requireAuth = createRequireAuth(options.jwtSecret);
  const chatLimiter = createRateLimiter({
    windowMs: 10_000,
    max: 5,
    keyFn: (req) => `chat:${req.user?.id ?? req.ip}`,
    code: 'CHAT_RATE_LIMITED',
    message: 'Rate limit exceeded: max 5 chat messages per 10 seconds.',
  });

  router.post(
    '/:id/chat',
    requireAuth,
    chatLimiter,
    validateBody(chatBodySchema),
    async (req, res, next) => {
      try {
        const matchId = String(req.params.id).trim();
        const message = await postChatMessage({
          matchId,
          userId: req.user!.id,
          text: req.body.text,
          bus: options.bus,
          llm: options.llm,
          hasLlmKey: options.hasLlmKey,
        });
        res.status(201).json({ message });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const matchId = String(req.params.id).trim();
      const rawLimit = req.query.limit;
      let limit = 50;
      if (rawLimit !== undefined && rawLimit !== '') {
        if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit.trim())) {
          throw new HttpError(400, 'INVALID_LIMIT', 'limit must be an integer between 1 and 100.');
        }
        limit = Number(rawLimit.trim());
        if (limit < 1 || limit > 100) {
          throw new HttpError(400, 'INVALID_LIMIT', 'limit must be between 1 and 100.');
        }
      }
      const messages = await getRecentChat(matchId, limit);
      res.status(200).json({ messages });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
