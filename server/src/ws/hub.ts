import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

const WS_PATH = '/ws';
const CLOSE_POLICY_VIOLATION = 1008;
const HEARTBEAT_INTERVAL_MS = 25000;

interface ParsedWsQuery {
  matchId: string;
  since: number | null;
}

function parseWsQuery(rawUrl: string | undefined): ParsedWsQuery | { error: string } {
  const url = new URL(rawUrl ?? WS_PATH, 'http://localhost');
  const matchId = url.searchParams.get('matchId')?.trim() ?? '';

  if (!matchId) {
    return { error: 'matchId query parameter is required.' };
  }

  const sinceRaw = url.searchParams.get('since');
  if (sinceRaw === null || sinceRaw.trim() === '') {
    return { matchId, since: null };
  }

  if (!/^\d+$/.test(sinceRaw.trim())) {
    return { error: 'since query parameter must be a non-negative integer.' };
  }

  const since = Number(sinceRaw.trim());
  if (!Number.isSafeInteger(since)) {
    return { error: 'since query parameter is out of range.' };
  }

  return { matchId, since };
}

interface TrackedSocket extends WebSocket {
  isAlive?: boolean;
}

export function attachWebSocketHub(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: WS_PATH });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as TrackedSocket;
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  wss.on('connection', (ws: TrackedSocket, req) => {
    const parsed = parseWsQuery(req.url);
    if ('error' in parsed) {
      ws.close(CLOSE_POLICY_VIOLATION, parsed.error);
      return;
    }

    const { matchId, since } = parsed;
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    console.log(`[ws] Connected matchId=${matchId} since=${since ?? 'live-only'}`);

    ws.send(
      JSON.stringify({
        type: 'connected',
        matchId,
        since,
        mode: 'echo',
      }),
    );

    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN) {
        return;
      }

      if (isBinary) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'UNSUPPORTED_FORMAT',
            message: 'Binary messages are not supported.',
          }),
        );
        return;
      }

      const rawText = data.toString('utf8');
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        ws.send(
          JSON.stringify({
            type: 'echo',
            matchId,
            since,
            text: rawText,
          }),
        );
        return;
      }

      ws.send(
        JSON.stringify({
          type: 'echo',
          matchId,
          since,
          message: parsedBody,
        }),
      );
    });

    ws.on('error', (err) => {
      console.error(`[ws] Socket error (matchId=${matchId}):`, err.message);
    });

    ws.on('close', () => {
      console.log(`[ws] Disconnected matchId=${matchId}`);
    });
  });

  return wss;
}
