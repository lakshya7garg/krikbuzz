import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { seedAdminFromEnv } from '../services/authService.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

const JWT_SECRET = 'test-jwt-secret-key-at-least-16-chars';

describe('Auth & roles (Part A)', () => {
  const app = createApp({
    auth: {
      jwtSecret: JWT_SECRET,
      jwtExpiresIn: '1h',
      rateLimitMax: 50,
      rateLimitWindowMs: 60_000,
    },
  });

  beforeAll(async () => {
    await startTestDb();
    await User.init();
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  it('signs up a fan, normalizes email, hashes password, and omits passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: '  Aarav@Example.COM  ',
      password: 'secret',
      name: 'Aarav',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'aarav@example.com',
      name: 'Aarav',
      role: 'fan',
    });
    expect(res.body.user.id).toBeTruthy();
    expect(res.body.user.passwordHash).toBeUndefined();

    const stored = await User.findOne({ email: 'aarav@example.com' }).select('+passwordHash');
    expect(stored).not.toBeNull();
    expect(stored!.passwordHash).not.toBe('secret');
    expect(stored!.passwordHash.startsWith('$2')).toBe(true);
  });

  it('rejects password shorter than 6 characters with 400', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'short@example.com',
      password: '12345',
      name: 'Short',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ignores client-supplied role:"admin" on signup', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'hacker@example.com',
      password: 'password123',
      name: 'Hacker',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');

    const stored = await User.findOne({ email: 'hacker@example.com' });
    expect(stored!.role).toBe('fan');
  });

  it('returns 409 for duplicate email (case-insensitive)', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'dup@example.com',
      password: 'password123',
      name: 'One',
    });

    const dup = await request(app).post('/api/auth/signup').send({
      email: 'DUP@EXAMPLE.COM',
      password: 'password456',
      name: 'Two',
    });

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('logs in with valid credentials and rejects wrong password with 401', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: '  FAN@example.com ',
      password: 'password123',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.user.role).toBe('fan');
    expect(ok.body.user.passwordHash).toBeUndefined();

    const bad = await request(app).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'wrong-password',
    });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('supports GET /api/auth/me and rejects missing, malformed, and expired tokens with 401', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'me@example.com',
      password: 'password123',
      name: 'Me',
    });

    const valid = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signup.body.token}`);
    expect(valid.status).toBe(200);
    expect(valid.body.user.email).toBe('me@example.com');
    expect(valid.body.user.passwordHash).toBeUndefined();

    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);

    const bad = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');

    const expiredToken = jwt.sign(
      { sub: signup.body.user.id, role: 'fan' },
      JWT_SECRET,
      { expiresIn: -10 },
    );
    const expired = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('seeds admin idempotently from env and allows login as admin', async () => {
    await seedAdminFromEnv('Admin@Krikbuzz.local', 'adminpass123');
    await seedAdminFromEnv('admin@krikbuzz.local', 'adminpass123');

    const count = await User.countDocuments({ email: 'admin@krikbuzz.local' });
    expect(count).toBe(1);

    const login = await request(app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.local',
      password: 'adminpass123',
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('admin');
  });

  it('rate limits auth routes with HTTP 429', async () => {
    const tightApp = createApp({
      auth: {
        jwtSecret: JWT_SECRET,
        jwtExpiresIn: '1h',
        rateLimitMax: 2,
        rateLimitWindowMs: 60_000,
      },
    });

    await request(tightApp).post('/api/auth/login').send({ email: 'a@b.com', password: 'secret' });
    await request(tightApp).post('/api/auth/login').send({ email: 'a@b.com', password: 'secret' });
    const third = await request(tightApp)
      .post('/api/auth/login')
      .send({ email: 'a@b.com', password: 'secret' });

    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('AUTH_RATE_LIMITED');
  });
});
