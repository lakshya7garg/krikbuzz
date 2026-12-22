import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../app.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus } from '../ws/bus.js';
import { attachWebSocketHub } from '../ws/hub.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

interface TestWsMessage {
  type: string;
  seq?: number;
  lastSeq?: number;
  replayedCount?: number;
  isReplay?: boolean;
}

function connectWs(url: string): Promise<{ ws: WebSocket; messages: TestWsMessage[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: TestWsMessage[] = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as TestWsMessage);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitForMessage(
  messages: TestWsMessage[],
  predicate: (m: TestWsMessage) => boolean,
  timeoutMs = 5000,
): Promise<TestWsMessage> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for WS message');
}

describe('WebSocket Hub replay-then-live (Part 1)', () => {
  let server: http.Server;
  let port: number;
  let bus: InProcessBus;
  let sim: MatchSimulator;

  beforeAll(async () => {
    await startTestDb();
    await Promise.all([Match.init(), Ball.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    bus = new InProcessBus();
    sim = new MatchSimulator({ bus, matchId: 'demo', seed: 20261222, oversLimit: 20 });
    await sim.recover();

    const app = createApp();
    server = http.createServer(app);
    attachWebSocketHub(server, {
      bus,
      getLastPublishedSeq: (id) => (id === 'demo' ? sim.getLastPublishedSeq() : undefined),
    });

    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as { port: number }).port;
  });

  async function closeServer() {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  it('closes with 1008 on missing matchId, unknown matchId, or invalid since', async () => {
    const wsMissing = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const codeMissing = await new Promise<number>((r) => wsMissing.on('close', (c) => r(c)));
    expect(codeMissing).toBe(1008);

    const wsBadSince = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=-2`);
    const codeBad = await new Promise<number>((r) => wsBadSince.on('close', (c) => r(c)));
    expect(codeBad).toBe(1008);

    const wsUnknown = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=nope&since=0`);
    const codeUnknown = await new Promise<number>((r) => wsUnknown.on('close', (c) => r(c)));
    expect(codeUnknown).toBe(1008);

    await closeServer();
  });

  it('replays missed balls in order before live balls and handles reconnect catch-up', async () => {
    for (let i = 0; i < 4; i++) {
      await sim.simulateTick();
    }

    const { ws, messages } = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
    await waitForMessage(messages, (m) => m.type === 'replay_complete');

    const replayedSeqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(replayedSeqs).toEqual([2, 3, 4]);

    // Live ball 5 arrives while connected
    await sim.simulateTick();
    await waitForMessage(messages, (m) => m.type === 'ball' && m.seq === 5);

    // Disconnect; balls 6 and 7 happen offline
    ws.close();
    await sim.simulateTick();
    await sim.simulateTick();

    // Reconnect with since=5 -> receives 6, 7 in order
    const reconnected = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=5`);
    await waitForMessage(reconnected.messages, (m) => m.type === 'replay_complete');
    const caughtUpSeqs = reconnected.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(caughtUpSeqs).toEqual([6, 7]);

    reconnected.ws.close();
    await closeServer();
  });

  it('never loses or duplicates a ball that arrives mid-replay during the DB read', async () => {
    for (let i = 0; i < 3; i++) {
      await sim.simulateTick();
    }

    // Slow down Ball.find during replay so a live tick (seq 4) lands mid-replay
    const origFind = Ball.find.bind(Ball);
    let slowed = false;
    const findSpy = vi.spyOn(Ball, 'find').mockImplementation(((...args: unknown[]) => {
      const q = origFind(...(args as Parameters<typeof Ball.find>));
      if (!slowed) {
        slowed = true;
        const origLean = q.lean.bind(q);
        q.lean = (async () => {
          await new Promise((r) => setTimeout(r, 120));
          return origLean();
        }) as typeof q.lean;
      }
      return q;
    }) as typeof Ball.find);

    const { ws, messages } = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    // Trigger ball 4 while DB replay query is still in flight
    await new Promise((r) => setTimeout(r, 40));
    await sim.simulateTick();

    await waitForMessage(messages, (m) => m.type === 'replay_complete');
    findSpy.mockRestore();

    // Also emit ball 5 after replay_complete
    await sim.simulateTick();
    await waitForMessage(messages, (m) => m.type === 'ball' && m.seq === 5);

    const seqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(seqs).size).toBe(5);

    ws.close();
    await closeServer();
  });

  it('uses lastPublishedSeq (not pre-save match.lastSeq) when since is omitted', async () => {
    await sim.simulateTick(); // seq 1 published
    // Simulate an in-flight seq allocation where match.lastSeq is 2, but ball 2 is not saved/published yet
    await Match.updateOne({ matchId: 'demo' }, { $set: { lastSeq: 2 } });

    const { ws, messages } = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    const snap = await waitForMessage(messages, (m) => m.type === 'scoreboard');
    expect(snap.lastSeq).toBe(1); // Must be 1, NOT 2!

    // If ball 2 now arrives on the bus, it must NOT be dropped
    const ball2 = await Ball.create({
      ...(await Ball.findOne({ matchId: 'demo', seq: 1 }).lean())!,
      _id: undefined,
      seq: 2,
      ballInOver: 2,
      label: '0.2',
    });
    bus.publish('demo', {
      type: 'ball',
      matchId: 'demo',
      seq: ball2.seq,
      cycle: ball2.cycle,
      innings: ball2.innings,
      over: ball2.over,
      ballInOver: ball2.ballInOver,
      label: ball2.label,
      isLegal: ball2.isLegal,
      battingTeam: ball2.battingTeam,
      bowlingTeam: ball2.bowlingTeam,
      batter: ball2.batter,
      nonStriker: ball2.nonStriker,
      bowler: ball2.bowler,
      runsOffBat: ball2.runsOffBat,
      extras: ball2.extras,
      totalRuns: ball2.totalRuns,
      isWicket: ball2.isWicket,
      wicketType: ball2.wicketType,
      dismissedPlayer: ball2.dismissedPlayer,
      fielder: ball2.fielder,
      moment: ball2.moment,
      templateLine: ball2.templateLine,
      commentary: ball2.commentary,
      commentaryStatus: ball2.commentaryStatus,
      isReplay: false,
      scoreboard: snap as never,
      createdAt: ball2.createdAt.toISOString(),
    });

    await waitForMessage(messages, (m) => m.type === 'ball' && m.seq === 2);
    ws.close();
    await closeServer();
  });
});
