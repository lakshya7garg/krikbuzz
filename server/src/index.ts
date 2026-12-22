import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { validateEnv } from './config/env.js';
import { DEMO_MATCH_ID } from './domain/t20Script.js';
import { seedAdminFromEnv } from './services/authService.js';
import { MatchSimulator } from './services/simulator.js';
import { InProcessBus } from './ws/bus.js';
import { attachWebSocketHub } from './ws/hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load root .env (if present) for local development; Render injects env vars directly
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

async function start(): Promise<void> {
  const env = validateEnv();
  await connectDB(env.MONGODB_URI);
  await seedAdminFromEnv(env.ADMIN_EMAIL, env.ADMIN_PASSWORD);

  // In-process event bus (Phase 4 subscribes the WS hub; Phase 9 G1 swaps for Redis)
  const bus = new InProcessBus();
  const demoSimulator = new MatchSimulator({
    bus,
    matchId: DEMO_MATCH_ID,
    intervalMs: env.SIM_INTERVAL_MS,
  });
  await demoSimulator.start();

  const simulators = new Map<string, MatchSimulator>([[DEMO_MATCH_ID, demoSimulator]]);

  const app = createApp({
    auth: {
      jwtSecret: env.JWT_SECRET,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
    },
    matches: {
      jwtSecret: env.JWT_SECRET,
      simulators,
    },
    predictions: {
      jwtSecret: env.JWT_SECRET,
    },
    chat: {
      jwtSecret: env.JWT_SECRET,
      bus,
    },
  });
  const server = http.createServer(app);
  const wss = attachWebSocketHub(server, {
    bus,
    getLastPublishedSeq: (id) => simulators.get(id)?.getLastPublishedSeq(),
  });

  server.listen(env.PORT, () => {
    console.log(`[server] Krikbuzz Live listening on port ${env.PORT} (${env.NODE_ENV})`);
    console.log(`[server] Health: http://localhost:${env.PORT}/api/health`);
    console.log(`[server] WebSocket: ws://localhost:${env.PORT}/ws?matchId=demo&since=0`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down gracefully...`);

    demoSimulator.stop();

    wss.close(() => {
      console.log('[ws] WebSocket hub closed.');
    });

    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });

    setTimeout(() => {
      console.error('[server] Forced exit after shutdown timeout.');
      process.exit(1);
    }, 8000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error('[server] Startup failed:', message);
  process.exit(1);
});
