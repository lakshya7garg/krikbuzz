import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { getSeededT20Script } from '../domain/t20Script.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { Prediction } from '../models/Prediction.js';
import { User } from '../models/User.js';
import { settleOverPredictions } from '../services/predictionService.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus, type MatchBusEvent } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

const JWT_SECRET = 'test-jwt-secret-key-at-least-16-chars';

describe('Predictions & leaderboard (Part 2)', () => {
  const bus = new InProcessBus();
  let sim: MatchSimulator;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await startTestDb();
    await Promise.all([User.init(), Match.init(), Ball.init(), Prediction.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    sim = new MatchSimulator({ bus, matchId: 'demo', seed: 20261222, oversLimit: 2 });
    await sim.recover();
    app = createApp({
      auth: { jwtSecret: JWT_SECRET, jwtExpiresIn: '1h', rateLimitMax: 100 },
      matches: { jwtSecret: JWT_SECRET, simulators: new Map([['demo', sim]]) },
      predictions: { jwtSecret: JWT_SECRET },
    });
  });

  async function signup(email: string, name: string): Promise<{ token: string; userId: string }> {
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name,
    });
    return { token: res.body.token, userId: res.body.user.id };
  }

  it('rejects late (started over), wrong-over, and invalid bucket predictions', async () => {
    const fan = await signup('fan1@example.com', 'Fan1');

    // Invalid bucket -> 400
    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '100+' });
    expect(badBucket.status).toBe(400);

    // Before ball 1, only over 1 is open; predicting over 2 -> 409
    const tooFar = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(tooFar.status).toBe(409);

    // Bowl first ball of over 1 -> over 1 is closed BEFORE ball save/broadcast
    await sim.simulateTick();

    const late = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(late.status).toBe(409);
  });

  it('prevents duplicate predictions including two simultaneous requests', async () => {
    const fan = await signup('race@example.com', 'RaceFan');

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(dup.status).toBe(409);
  });

  it('scores 10/3/0 using total runs incl. extras, emits WS events, settles idempotently, and totals across cycles', async () => {
    const events: MatchBusEvent[] = [];
    const unsub = bus.subscribe('demo', (e) => events.push(e));

    const fanExact = await signup('exact@example.com', 'Exact');
    const fanNear = await signup('near@example.com', 'Near');
    const fanMiss = await signup('miss@example.com', 'Miss');

    // Compute exact runs of over 1 from the deterministic 2-over script
    const script = getSeededT20Script(20261222, 2);
    const over1Script = script.filter((d) => d.innings === 1 && d.over === 1);
    const over1Runs = over1Script.reduce((s, d) => s + d.totalRuns, 0);
    const actualBucket = over1Runs <= 5 ? '0-5' : over1Runs <= 10 ? '6-10' : '11+';
    const neighborBucket = actualBucket === '0-5' ? '6-10' : actualBucket === '6-10' ? '11+' : '6-10';
    const missBucket = actualBucket === '0-5' ? '11+' : actualBucket === '11+' ? '0-5' : null;

    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 1, bucket: actualBucket });

    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanNear.token}`)
      .send({ innings: 1, over: 1, bucket: neighborBucket });

    if (missBucket) {
      await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanMiss.token}`)
        .send({ innings: 1, over: 1, bucket: missBucket });
    }

    // Bowl over 1 completely
    for (let i = 0; i < over1Script.length; i++) {
      await sim.simulateTick();
    }

    // Verify prediction_locked was emitted before ball 1, and leaderboard after over 1
    const lockIdx = events.findIndex((e) => e.type === 'prediction_locked' && e.over === 1);
    const ball1Idx = events.findIndex((e) => e.type === 'ball' && e.seq === 1);
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(lockIdx).toBeLessThan(ball1Idx);
    expect(events.some((e) => e.type === 'leaderboard' && e.settledOver.over === 1)).toBe(true);

    // Run settlement a second time -> idempotent (points stay identical)
    await settleOverPredictions('demo', 1, 1, 1, false);

    const lb1 = await request(app).get('/api/matches/demo/leaderboard');
    expect(lb1.status).toBe(200);
    expect(lb1.body.scope).toBe('all_cycles');
    expect(lb1.body.leaderboard[0]).toMatchObject({ name: 'Exact', points: 10, exactHits: 1 });
    expect(lb1.body.leaderboard[1]).toMatchObject({ name: 'Near', points: 3, nearHits: 1 });
    if (missBucket) {
      expect(lb1.body.leaderboard[2]).toMatchObject({ name: 'Miss', points: 0 });
    }

    // Finish rest of cycle 1 so cycle 2 starts, then predict over 1 of cycle 2
    const remainingCycle1 = script.length - over1Script.length;
    for (let i = 0; i < remainingCycle1; i++) {
      await sim.simulateTick();
    }

    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 1, bucket: actualBucket });

    for (let i = 0; i < over1Script.length; i++) {
      await sim.simulateTick();
    }

    const lb2 = await request(app).get('/api/matches/demo/leaderboard');
    expect(lb2.body.leaderboard[0]).toMatchObject({ name: 'Exact', points: 20, exactHits: 2 });

    unsub();
  });

  it('voids pending predictions for overs never bowled when innings ends early', async () => {
    const fan = await signup('void@example.com', 'VoidFan');
    // Insert a pending prediction for over 20 of innings 1, then settle innings 1 ending at over 1
    await Prediction.create({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 20,
      userId: fan.userId,
      userName: 'VoidFan',
      bucket: '6-10',
      status: 'pending',
    });

    await sim.simulateTick();
    await settleOverPredictions('demo', 1, 1, 1, true);

    const meRes = await request(app)
      .get('/api/matches/demo/predictions/me')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.predictions[0].status).toBe('void');
    expect(meRes.body.predictions[0].points).toBeNull();

    // Void predictions do not appear as scored points on leaderboard
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.body.leaderboard).toEqual([]);
  });
});
