import { describe, it, expect } from '@jest/globals';
import { allowedOrigins, corsOptions } from '../src/config/cors.js';

const check = (env, origin) =>
  new Promise((resolve) => corsOptions(env).origin(origin, (err, ok) => resolve(ok)));

describe('CORS allow-list', () => {
  it('allows the local client addresses in development, including vite preview and 127.0.0.1', async () => {
    const env = { NODE_ENV: 'development', CORS_ORIGIN: 'http://localhost:5173' };
    for (const o of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173']) {
      expect(await check(env, o)).toBe(true);
    }
    expect(await check(env, 'https://evil.example')).toBe(false);
  });

  it('allows only configured addresses in production', async () => {
    const env = { NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com, https://www.example.com/', CLIENT_URL: 'https://app.example.com' };
    expect(allowedOrigins(env)).toEqual(['https://app.example.com', 'https://www.example.com']);
    expect(await check(env, 'https://www.example.com')).toBe(true);
    expect(await check(env, 'http://localhost:5173')).toBe(false);
  });

  it('lets requests without an Origin through (curl, server-to-server)', async () => {
    expect(await check({ NODE_ENV: 'production', CLIENT_URL: 'https://app.example.com' }, undefined)).toBe(true);
  });
});
