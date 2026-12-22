import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { deriveScoreboard, getOpenPredictionWindow } from '../domain/scoreboard.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { serializeBall } from '../services/matchService.js';
import type { BallBroadcastEvent, MatchBus, MatchBusEvent } from './bus.js';

const WS_PATH = '/ws';
const CLOSE_POLICY_VIOLATION = 1008;
const CLOSE_TRY_AGAIN = 1011;
const HEARTBEAT_INTERVAL_MS = 25_000;
const REPLAY_BATCH_SIZE = 200;
const MAX_REPLAY_BUFFER = 500;
const MAX_SEND_BACKLOG_BYTES = 1024 * 1024; // 1 MB per slow client

export interface WebSocketHubOptions {
  bus: MatchBus;
  /** Returns the last actually saved & published seq for matchId (never pre-save match.lastSeq). */
  getLastPublishedSeq?: (matchId: string) => number | undefined;
}

interface ParsedWsQuery {
  matchId: string;
  since: number | null;
}

interface TrackedSocket extends WebSocket {
  isAlive?: boolean;
}

interface RoomClient {
  ws: TrackedSocket;
  mode: 'REPLAYING' | 'LIVE';
  buffer: MatchBusEvent[];
  lastSentSeq: number;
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

function safeSend(ws: TrackedSocket, payload: string): boolean {
  if (ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  if (ws.bufferedAmount > MAX_SEND_BACKLOG_BYTES) {
    ws.close(CLOSE_TRY_AGAIN, 'Client send backlog exceeded.');
    return false;
  }
  ws.send(payload);
  return true;
}

export function attachWebSocketHub(
  server: HttpServer,
  options: WebSocketHubOptions,
): WebSocketServer {
  const wss = new WebSocketServer({ server, path: WS_PATH });
  const rooms = new Map<string, Set<RoomClient>>();
  const busUnsubs = new Map<string, () => void>();

  const ensureRoomSubscribed = (matchId: string): Set<RoomClient> => {
    let room = rooms.get(matchId);
    if (!room) {
      room = new Set();
      rooms.set(matchId, room);

      // Single bus subscription per room; serializes each live event ONCE for all live clients.
      const unsub = options.bus.subscribe(matchId, (event) => {
        const currentRoom = rooms.get(matchId);
        if (!currentRoom || currentRoom.size === 0) return;

        const serialized = JSON.stringify(event);

        for (const client of currentRoom) {
          if (client.ws.readyState !== WebSocket.OPEN) continue;

          if (client.mode === 'REPLAYING') {
            if (client.buffer.length >= MAX_REPLAY_BUFFER) {
              client.ws.close(CLOSE_TRY_AGAIN, 'Replay buffer limit exceeded.');
              continue;
            }
            client.buffer.push(event);
            continue;
          }

          if (event.type === 'ball') {
            if (event.seq <= client.lastSentSeq) continue;
            if (safeSend(client.ws, serialized)) {
              client.lastSentSeq = event.seq;
            }
          } else {
            safeSend(client.ws, serialized);
          }
        }
      });

      busUnsubs.set(matchId, unsub);
    }
    return room;
  };

  const removeClient = (matchId: string, client: RoomClient) => {
    const room = rooms.get(matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      rooms.delete(matchId);
      const unsub = busUnsubs.get(matchId);
      if (unsub) {
        unsub();
        busUnsubs.delete(matchId);
      }
    }
  };

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const socket = ws as TrackedSocket;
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
    for (const unsub of busUnsubs.values()) {
      unsub();
    }
    busUnsubs.clear();
    rooms.clear();
  });

  wss.on('connection', async (ws: TrackedSocket, req) => {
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

    // 1. Subscribe to the room and start buffering BEFORE any DB await.
    const room = ensureRoomSubscribed(matchId);
    const client: RoomClient = {
      ws,
      mode: 'REPLAYING',
      buffer: [],
      lastSentSeq: since ?? -1,
    };
    room.add(client);

    ws.on('close', () => {
      removeClient(matchId, client);
    });

    ws.on('error', (err) => {
      console.error(`[ws] Socket error (matchId=${matchId}):`, err.message);
      removeClient(matchId, client);
    });

    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN || isBinary) {
        if (isBinary) {
          safeSend(
            ws,
            JSON.stringify({
              type: 'error',
              code: 'UNSUPPORTED_FORMAT',
              message: 'Binary messages are not supported.',
            }),
          );
        }
        return;
      }

      try {
        const msg = JSON.parse(data.toString('utf8')) as { type?: string };
        if (msg && msg.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', ts: new Date().toISOString() }));
        }
      } catch {
        safeSend(
          ws,
          JSON.stringify({
            type: 'error',
            code: 'BAD_MESSAGE',
            message: 'Expected JSON payload.',
          }),
        );
      }
    });

    try {
      const match = await Match.findOne({ matchId }).lean();
      if (!match) {
        removeClient(matchId, client);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(CLOSE_POLICY_VIOLATION, `Match '${matchId}' not found.`);
        }
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        removeClient(matchId, client);
        return;
      }

      if (since === null) {
        // Without `since`: use last published ball's seq (NEVER match.lastSeq), send scoreboard snapshot.
        const [cycleBalls, latestBall] = await Promise.all([
          Ball.find({ matchId, cycle: match.currentCycle }).sort({ seq: 1 }).lean(),
          Ball.findOne({ matchId }).sort({ seq: -1 }).select({ seq: 1 }).lean(),
        ]);

        if (ws.readyState !== WebSocket.OPEN) {
          removeClient(matchId, client);
          return;
        }

        const publishedFromMem = options.getLastPublishedSeq?.(matchId) ?? 0;
        const watermark = Math.max(latestBall?.seq ?? 0, publishedFromMem);
        client.lastSentSeq = watermark;

        const scoreboard = deriveScoreboard(cycleBalls, {
          oversLimit: match.oversLimit,
          defaultBattingTeam: match.teamA.shortName,
          defaultBowlingTeam: match.teamB.shortName,
        });

        safeSend(
          ws,
          JSON.stringify({
            type: 'scoreboard',
            matchId,
            cycle: match.currentCycle,
            lastSeq: watermark,
            scoreboard,
            openPrediction: getOpenPredictionWindow(scoreboard, match.oversLimit, {
              closedInnings: match.closedInnings,
              closedThroughOver: match.closedThroughOver,
            }),
          }),
        );
      } else {
        // With `since`: replay from DB in batches of 200 (seq > since, ascending).
        const oldestBall = await Ball.findOne({ matchId }).sort({ seq: 1 }).select({ seq: 1 }).lean();
        const oldestRetainedSeq = oldestBall?.seq ?? null;
        const truncated = oldestRetainedSeq !== null && since < oldestRetainedSeq - 1;

        let cursor = since;
        let replayedCount = 0;

        while (ws.readyState === WebSocket.OPEN) {
          const batch = await Ball.find({ matchId, seq: { $gt: cursor } })
            .sort({ seq: 1 })
            .limit(REPLAY_BATCH_SIZE)
            .lean();

          if (batch.length === 0) break;

          // Build scoreboard incrementally across replay batches for this cycle if needed
          for (const doc of batch) {
            if (ws.readyState !== WebSocket.OPEN) break;
            if (doc.seq <= client.lastSentSeq) continue;

            const serialized = serializeBall(doc);
            const replayMsg: Omit<BallBroadcastEvent, 'scoreboard'> & { scoreboard?: unknown } = {
              ...serialized,
              isReplay: true,
            };
            if (!safeSend(ws, JSON.stringify(replayMsg))) break;

            client.lastSentSeq = doc.seq;
            cursor = doc.seq;
            replayedCount += 1;
          }

          if (batch.length < REPLAY_BATCH_SIZE) break;
        }

        if (ws.readyState !== WebSocket.OPEN) {
          removeClient(matchId, client);
          return;
        }

        // Flush buffered live events synchronously (no await), skipping already-sent seqs.
        const bufferedBalls = client.buffer
          .filter((e): e is BallBroadcastEvent => e.type === 'ball')
          .sort((a, b) => a.seq - b.seq);
        const bufferedOthers = client.buffer.filter((e) => e.type !== 'ball');

        for (const ballEvt of bufferedBalls) {
          if (ballEvt.seq <= client.lastSentSeq) continue;
          if (!safeSend(ws, JSON.stringify(ballEvt))) break;
          client.lastSentSeq = ballEvt.seq;
        }
        for (const otherEvt of bufferedOthers) {
          safeSend(ws, JSON.stringify(otherEvt));
        }

        client.buffer = [];
        client.mode = 'LIVE';

        safeSend(
          ws,
          JSON.stringify({
            type: 'replay_complete',
            matchId,
            fromSeq: since,
            lastSeq: client.lastSentSeq,
            replayedCount,
            oldestRetainedSeq,
            truncated,
          }),
        );
        return;
      }

      // Flush buffer for live-only (`since` omitted) connections
      const bufferedBalls = client.buffer
        .filter((e): e is BallBroadcastEvent => e.type === 'ball')
        .sort((a, b) => a.seq - b.seq);
      const bufferedOthers = client.buffer.filter((e) => e.type !== 'ball');

      for (const ballEvt of bufferedBalls) {
        if (ballEvt.seq <= client.lastSentSeq) continue;
        if (!safeSend(ws, JSON.stringify(ballEvt))) break;
        client.lastSentSeq = ballEvt.seq;
      }
      for (const otherEvt of bufferedOthers) {
        safeSend(ws, JSON.stringify(otherEvt));
      }

      client.buffer = [];
      client.mode = 'LIVE';
    } catch (err) {
      console.error(`[ws] Replay error (matchId=${matchId}):`, err);
      removeClient(matchId, client);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(CLOSE_TRY_AGAIN, 'Failed to initialize stream.');
      }
    }
  });

  return wss;
}
