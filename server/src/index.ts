import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { validateEnv } from './config/env.js';
import { attachWebSocketHub } from './ws/hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load root .env (if present) for local development; Render injects env vars directly
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

async function start(): Promise<void> {
  const env = validateEnv();
  await connectDB(env.MONGODB_URI);

  const app = createApp();
  const server = http.createServer(app);
  const wss = attachWebSocketHub(server);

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
