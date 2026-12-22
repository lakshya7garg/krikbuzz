import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './errorHandler.js';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyFn?: (req: Request) => string;
  code?: string;
  message?: string;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const {
    windowMs,
    max,
    keyFn = (req) => req.ip || req.socket.remoteAddress || 'unknown',
    code = 'RATE_LIMITED',
    message = 'Too many requests. Please try again later.',
  } = options;

  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const key = keyFn(req);

    const existing = hits.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      hits.set(key, recent);
      next(new HttpError(429, code, message));
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    // Opportunistic cleanup so the map cannot grow unbounded
    if (hits.size > 10000) {
      for (const [k, timestamps] of hits) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          hits.delete(k);
        } else {
          hits.set(k, active);
        }
      }
    }

    next();
  };
}
