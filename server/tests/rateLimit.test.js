import { describe, it, expect } from '@jest/globals';
import { rateLimit } from '../src/middlewares/rateLimit.js';

function memoryRedis() {
  const m = new Map();
  return {
    incr: async (k) => {
      m.set(k, (m.get(k) || 0) + 1);
      return m.get(k);
    },
    expire: async () => 1,
  };
}

const run = (mw, req = { ip: '1.2.3.4', body: {} }) =>
  new Promise((resolve) => {
    const headers = {};
    const res = { setHeader: (k, v) => (headers[k] = v) };
    mw(req, res, (err) => resolve({ err, headers }));
  });

describe('rateLimit middleware', () => {
  it('allows up to the limit, then answers 429 with Retry-After', async () => {
    const mw = rateLimit({ name: 't', limit: 3, windowSeconds: 60, redis: memoryRedis() });
    for (let i = 0; i < 3; i++) expect((await run(mw)).err).toBeUndefined();
    const blocked = await run(mw);
    expect(blocked.err.statusCode).toBe(429);
    expect(Number(blocked.headers['Retry-After'])).toBeGreaterThan(0);
    expect(blocked.headers['RateLimit-Remaining']).toBe('0');
  });

  it('counts each key separately', async () => {
    const mw = rateLimit({ name: 't', limit: 1, windowSeconds: 60, redis: memoryRedis(), key: (r) => r.body.email });
    expect((await run(mw, { ip: 'x', body: { email: 'a' } })).err).toBeUndefined();
    expect((await run(mw, { ip: 'x', body: { email: 'b' } })).err).toBeUndefined();
    expect((await run(mw, { ip: 'x', body: { email: 'a' } })).err.statusCode).toBe(429);
  });

  it('allows requests when Redis fails, and when the limit is 0', async () => {
    const broken = { incr: async () => Promise.reject(new TypeError('down')), expire: async () => 1 };
    expect((await run(rateLimit({ name: 't', limit: 1, windowSeconds: 60, redis: broken }))).err).toBeUndefined();
    expect((await run(rateLimit({ name: 't', limit: () => 0, windowSeconds: 60, redis: broken }))).err).toBeUndefined();
  });

  it('does not wait for Redis while it is reconnecting', async () => {
    const hanging = { status: 'reconnecting', incr: () => new Promise(() => {}), expire: async () => 1 };
    const started = Date.now();
    expect((await run(rateLimit({ name: 't', limit: 1, windowSeconds: 60, redis: hanging }))).err).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('gives up on a Redis that never answers', async () => {
    const silent = { status: 'ready', incr: () => new Promise(() => {}), expire: async () => 1 };
    const started = Date.now();
    expect((await run(rateLimit({ name: 't', limit: 1, windowSeconds: 60, redis: silent }))).err).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
