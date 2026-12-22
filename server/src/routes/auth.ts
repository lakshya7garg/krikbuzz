import { Router } from 'express';
import { z } from 'zod';
import { createRequireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import {
  getUserProfile,
  loginUser,
  signupUser,
  type AuthConfig,
} from '../services/authService.js';

// Note: Zod strips unknown keys (including any client-supplied `role`) by default.
const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(60),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required').max(128),
});

export interface AuthRouterOptions extends AuthConfig {
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);
  const authLimiter = createRateLimiter({
    windowMs: options.rateLimitWindowMs ?? 60_000,
    max: options.rateLimitMax ?? 20,
    code: 'AUTH_RATE_LIMITED',
    message: 'Too many authentication attempts. Please wait and try again.',
  });

  router.post('/signup', authLimiter, validateBody(signupSchema), async (req, res, next) => {
    try {
      const result = await signupUser(req.body, options);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authLimiter, validateBody(loginSchema), async (req, res, next) => {
    try {
      const result = await loginUser(req.body, options);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const user = await getUserProfile(req.user!.id);
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
