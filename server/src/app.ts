import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { errorHandler, HttpError } from './middleware/errorHandler.js';
import { createAskRouter, type AskRouterOptions } from './routes/ask.js';
import { createAuthRouter, type AuthRouterOptions } from './routes/auth.js';
import { createChatRouter, type ChatRouterOptions } from './routes/chat.js';
import { healthRouter } from './routes/health.js';
import { createMatchesRouter, type MatchesRouterOptions } from './routes/matches.js';
import {
  createPredictionsRouter,
  type PredictionsRouterOptions,
} from './routes/predictions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const defaultClientDistPath = path.resolve(__dirname, '../../client/dist');

export interface CreateAppOptions {
  clientDistPath?: string;
  corsOrigin?: string;
  auth?: AuthRouterOptions;
  matches?: MatchesRouterOptions;
  predictions?: PredictionsRouterOptions;
  chat?: ChatRouterOptions;
  ask?: AskRouterOptions;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const clientDistPath = options.clientDistPath ?? defaultClientDistPath;
  const allowedOrigins = (options.corsOrigin ?? process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes(origin) || allowedOrigins.includes('*'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // API routes
  app.use('/api', healthRouter);

  if (options.auth) {
    app.use('/api/auth', createAuthRouter(options.auth));
  }

  if (options.matches) {
    app.use('/api/matches', createMatchesRouter(options.matches));
  }

  if (options.predictions) {
    app.use('/api/matches', createPredictionsRouter(options.predictions));
  }

  if (options.chat) {
    app.use('/api/matches', createChatRouter(options.chat));
  }

  if (options.ask) {
    app.use('/api/matches', createAskRouter(options.ask));
  }

  // Unknown API routes return JSON 404 (never index.html)
  app.use('/api', (_req, _res, next) => {
    next(new HttpError(404, 'NOT_FOUND', 'API route not found.'));
  });

  // Built client static assets + SPA fallback
  const indexHtmlPath = path.join(clientDistPath, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistPath));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next(new HttpError(404, 'NOT_FOUND', 'Route not found.'));
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.use((_req, _res, next) => {
      next(new HttpError(404, 'NOT_FOUND', 'Client build not found. Run npm run build first.'));
    });
  }

  // Central error handler (no stack traces leaked to clients)
  app.use(errorHandler);

  return app;
}
