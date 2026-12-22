import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSeededT20Script } from '../domain/t20Script.js';
import { HttpError } from '../middleware/errorHandler.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus, type MatchBusEvent } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

describe('MatchSimulator (Part C)', () => {
  beforeAll(async () => {
    await startTestDb();
    await Match.init();
    await Ball.init();
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  it('keeps seq strictly increasing across an entire cycle rollover with no reset', async () => {
    const bus = new InProcessBus();
    const published: MatchBusEvent[] = [];
    bus.subscribe('mini', (evt) => published.push(evt));

    const sim = new MatchSimulator({
      bus,
      matchId: 'mini',
      seed: 42,
      oversLimit: 2,
      intervalMs: 2500,
    });
    await sim.recover();

    const scriptLen = getSeededT20Script(42, 2).length;
    expect(scriptLen).toBeGreaterThan(0);

    // Bowl full cycle 1 + first 2 balls of cycle 2
    for (let i = 0; i < scriptLen + 2; i++) {
      await sim.simulateTick();
    }

    const balls = await Ball.find({ matchId: 'mini' }).sort({ seq: 1 }).lean();
    expect(balls.length).toBe(scriptLen + 2);

    // Strictly increasing seq across rollover
    for (let i = 1; i < balls.length; i++) {
      expect(balls[i].seq).toBe(balls[i - 1].seq + 1);
    }

    // Cycle rollover happened cleanly without resetting seq
    expect(balls[scriptLen - 1].cycle).toBe(1);
    expect(balls[scriptLen].cycle).toBe(2);
    expect(balls[scriptLen].seq).toBe(scriptLen + 1);
    expect(balls[scriptLen].innings).toBe(1);
    expect(balls[scriptLen].over).toBe(1);
    expect(balls[scriptLen].label).toBe('0.1');

    // Bus received cycle_started right at rollover
    expect(published.some((e) => e.type === 'cycle_started' && e.cycle === 2)).toBe(true);
    // Watermark tracks last saved/published ball
    expect(sim.getLastPublishedSeq()).toBe(scriptLen + 2);
  });

  it('recovers exact seq, cycle, innings, and script cursor after restart', async () => {
    const bus = new InProcessBus();
    const sim1 = new MatchSimulator({ bus, matchId: 'recover-test', seed: 99, oversLimit: 2 });
    await sim1.recover();

    for (let i = 0; i < 8; i++) {
      await sim1.simulateTick();
    }
    const beforeRestart = await Ball.findOne({ matchId: 'recover-test' }).sort({ seq: -1 }).lean();
    expect(beforeRestart!.seq).toBe(8);

    // Simulate a process restart: new instance, recover from DB
    const sim2 = new MatchSimulator({ bus, matchId: 'recover-test', seed: 99, oversLimit: 2 });
    await sim2.recover();
    expect(sim2.getLastPublishedSeq()).toBe(8);

    const next = await sim2.simulateTick();
    expect(next.ball.seq).toBe(9);
    const fullScript = getSeededT20Script(99, 2);
    expect(next.ball.label).toBe(fullScript[8].label);
    expect(next.ball.batter).toBe(fullScript[8].batter);
  });

  it('prevents duplicate seq when two simulate calls happen simultaneously', async () => {
    const bus = new InProcessBus();
    const sim = new MatchSimulator({ bus, matchId: 'race-test', seed: 7, oversLimit: 2 });
    await sim.recover();

    const results = await Promise.allSettled([sim.simulateTick(), sim.simulateTick()]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(HttpError);
    expect(((rejected[0] as PromiseRejectedResult).reason as HttpError).statusCode).toBe(409);

    const balls = await Ball.find({ matchId: 'race-test' }).sort({ seq: 1 }).lean();
    expect(balls).toHaveLength(1);
    expect(balls[0].seq).toBe(1);

    // Next tick proceeds cleanly with seq 2
    const second = await sim.simulateTick();
    expect(second.ball.seq).toBe(2);
  });

  it('keeps average tick gaps near SIM_INTERVAL_MS and under 3 s even with slow DB writes', async () => {
    const bus = new InProcessBus();
    const intervalMs = 2500;
    const slowWriteMs = 650; // Without drift compensation, gaps would be ~3150 ms (> 3 s).

    const originalCreate = Ball.create.bind(Ball);
    const createSpy = vi.spyOn(Ball, 'create').mockImplementation(async (doc) => {
      await new Promise((resolve) => setTimeout(resolve, slowWriteMs));
      return originalCreate(doc);
    });

    const tickStarts: number[] = [];
    const sim = new MatchSimulator({ bus, matchId: 'drift-test', seed: 11, oversLimit: 2, intervalMs });
    const origTick = sim.simulateTick.bind(sim);
    vi.spyOn(sim, 'simulateTick').mockImplementation(async () => {
      tickStarts.push(Date.now());
      return origTick();
    });

    try {
      await sim.start();
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for 3 ticks')), 15_000);
        const unsub = bus.subscribe('drift-test', (evt) => {
          if (evt.type === 'ball' && evt.seq >= 3) {
            clearTimeout(timeout);
            unsub();
            resolve();
          }
        });
      });
    } finally {
      sim.stop();
      createSpy.mockRestore();
      vi.restoreAllMocks();
    }

    expect(tickStarts.length).toBeGreaterThanOrEqual(3);
    const gap1 = tickStarts[1] - tickStarts[0];
    const gap2 = tickStarts[2] - tickStarts[1];
    const avgGap = (gap1 + gap2) / 2;

    expect(gap1).toBeLessThan(3000);
    expect(gap2).toBeLessThan(3000);
    expect(avgGap).toBeGreaterThanOrEqual(2350);
    expect(avgGap).toBeLessThan(2750);
  }, 20_000);
});
