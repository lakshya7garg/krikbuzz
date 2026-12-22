import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import { seedAdminFromEnv } from '../services/authService.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

const JWT_SECRET = 'test-jwt-secret-key-at-least-16-chars';

describe('Matches REST API & admin simulate (Part D)', () => {
  const bus = new InProcessBus();
  const simulator = new MatchSimulator({ bus, matchId: 'demo', seed: 20261222, oversLimit: 20 });
  const app = createApp({
    auth: { jwtSecret: JWT_SECRET, jwtExpiresIn: '1h', rateLimitMax: 50 },
    matches: { jwtSecret: JWT_SECRET, simulators: new Map([['demo', simulator]]) },
  });

  beforeAll(async () => {
    await startTestDb();
    await Promise.all([User.init(), Match.init(), Ball.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    await simulator.recover();
    await seedAdminFromEnv('admin@krikbuzz.local', 'adminpass');
  });

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(app).post('/api/auth/login').send({ email, password });
    return res.body.token as string;
  }

  it('enforces admin-only POST /api/matches/:id/simulate (401 unauth, 403 fan, 200 admin)', async () => {
    // No token -> 401
    const unauth = await request(app).post('/api/matches/demo/simulate');
    expect(unauth.status).toBe(401);

    // Fan token -> 403
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });
    const fanRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${signup.body.token}`);
    expect(fanRes.status).toBe(403);
    expect(fanRes.body.error.code).toBe('FORBIDDEN');

    // Admin token -> 200
    const adminToken = await loginAs('admin@krikbuzz.local', 'adminpass');
    const adminRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.ball.seq).toBe(1);
    expect(adminRes.body.ball.type).toBe('ball');
    expect(adminRes.body.ball.label).toBe('0.1');
    expect(adminRes.body.scoreboard).toBeDefined();
  });

  it('returns matches, state, and ordered balls?since= with validation and retention metadata', async () => {
    const adminToken = await loginAs('admin@krikbuzz.local', 'adminpass');
    for (let i = 0; i < 4; i++) {
      await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`);
    }

    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.matches).toHaveLength(1);
    expect(matchesRes.body.matches[0].matchId).toBe('demo');

    const stateRes = await request(app).get('/api/matches/demo/state');
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.lastPublishedSeq).toBe(4);
    expect(stateRes.body.openPrediction).toBeDefined();

    // Balls since 2 -> strictly [3, 4] in ascending order
    const ballsRes = await request(app).get('/api/matches/demo/balls?since=2');
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4]);
    expect(ballsRes.body.oldestRetainedSeq).toBe(1);
    expect(ballsRes.body.truncated).toBe(false);

    // Simulate TTL having pruned balls 1 and 2 -> since=0 is now truncated
    await Ball.deleteMany({ matchId: 'demo', seq: { $lte: 2 } });
    const truncatedRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(truncatedRes.status).toBe(200);
    expect(truncatedRes.body.oldestRetainedSeq).toBe(3);
    expect(truncatedRes.body.truncated).toBe(true);
    expect(truncatedRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4]);

    // Validation: bad since -> 400
    const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(badSince.status).toBe(400);
    expect(badSince.body.error.code).toBe('INVALID_SINCE');

    const alphaSince = await request(app).get('/api/matches/demo/balls?since=abc');
    expect(alphaSince.status).toBe(400);

    // Unknown match -> 404
    const missingMatch = await request(app).get('/api/matches/nope/balls?since=0');
    expect(missingMatch.status).toBe(404);
    expect(missingMatch.body.error.code).toBe('MATCH_NOT_FOUND');
  });
});
