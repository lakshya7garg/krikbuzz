import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import type { LLMProvider } from '../services/llm/provider.js';
import { MockLLMProvider } from '../services/llm/mockProvider.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus, type MatchBusEvent } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

const JWT_SECRET = 'test-jwt-secret-key-at-least-16-chars';

describe('Chat & moderation (Part 3)', () => {
  let bus: InProcessBus;
  let sim: MatchSimulator;

  beforeAll(async () => {
    await startTestDb();
    await Promise.all([User.init(), Match.init(), ChatMessage.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
    bus = new InProcessBus();
    sim = new MatchSimulator({ bus, matchId: 'demo', seed: 20261222, oversLimit: 20 });
    await sim.recover();
  });

  function buildApp(llm?: LLMProvider, hasLlmKey = false) {
    return createApp({
      auth: { jwtSecret: JWT_SECRET, jwtExpiresIn: '1h', rateLimitMax: 100 },
      chat: { jwtSecret: JWT_SECRET, bus, llm, hasLlmKey },
    });
  }

  async function signup(app: ReturnType<typeof createApp>, email = 'chat@example.com') {
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name: 'Chatter',
    });
    return res.body.token as string;
  }

  it('broadcasts clean chat via WS and enforces 5 messages per 10s rate limit (429 + Retry-After)', async () => {
    const app = buildApp();
    const token = await signup(app);
    const events: MatchBusEvent[] = [];
    const unsub = bus.subscribe('demo', (e) => events.push(e));

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: `Great shot #${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Message 6' });
    expect(sixth.status).toBe(429);
    expect(sixth.headers['retry-after']).toBeDefined();
    expect(events.filter((e) => e.type === 'chat')).toHaveLength(5);

    const history = await request(app).get('/api/matches/demo/chat?limit=50');
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(5);
    unsub();
  });

  it('blocks English, Hindi/Hinglish, and letter-swapped abuse with 422 without storing or broadcasting', async () => {
    const app = buildApp();
    const token = await signup(app);
    const events: MatchBusEvent[] = [];
    const unsub = bus.subscribe('demo', (e) => events.push(e));

    for (const bad of ['you are an asshole', 'total chutiya bowling', 'f*ck this', 'b1tch', 'bh0sd1k3']) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text: bad });
      expect(res.status).toBe(422);
    }

    expect(await ChatMessage.countDocuments()).toBe(0);
    expect(events).toHaveLength(0);
    unsub();
  });

  it('falls back to local word list when LLM moderation times out', async () => {
    const slowLlm: LLMProvider = {
      ...new MockLLMProvider(),
      moderateText: () =>
        new Promise((resolve) => setTimeout(() => resolve({ flagged: true }), 3500)),
    };
    const app = buildApp(slowLlm, true);
    const token = await signup(app);

    // Clean text should pass after 2s timeout fallback
    const cleanRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'What a yorker!' });
    expect(cleanRes.status).toBe(201);

    // Dirty text is still blocked by local word list immediately
    const dirtyRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'total madarchod' });
    expect(dirtyRes.status).toBe(422);
  }, 10_000);

  it('blocks HTML input with 400 plain-text validation', async () => {
    const app = buildApp();
    const token = await signup(app);

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '<script>alert(1)</script>' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PLAIN_TEXT_ONLY');
  });
});
