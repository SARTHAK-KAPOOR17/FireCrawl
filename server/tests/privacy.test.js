import { describe, it, expect, jest } from '@jest/globals';
import { Writable } from 'stream';
import bcrypt from 'bcryptjs';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { ErrorCodes } from '@scraper/shared';
import { deleteAccount } from '../src/modules/auth/accountDeletion.js';
import { deleteAccountSchema } from '../src/modules/auth/auth.validation.js';

function makeModels({ user, activeRun = null }) {
  const calls = [];
  const del = (name, count) =>
    jest.fn(async (filter) => {
      calls.push([name, filter]);
      return { deletedCount: count };
    });
  return {
    calls,
    models: {
      User: {
        findById: jest.fn(async () => user),
        deleteOne: del('User', 1),
      },
      Job: { deleteMany: del('Job', 2) },
      JobRun: { findOne: jest.fn(async () => activeRun), deleteMany: del('JobRun', 3) },
      Result: { deleteMany: del('Result', 40) },
    },
  };
}

describe('Account deletion (data deletion request)', () => {
  const userId = 'u1';

  it('deletes the user and all their jobs, runs and results', async () => {
    const user = { _id: userId, email: 'me@example.com', passwordHash: await bcrypt.hash('pw-123456', 4) };
    const { models, calls } = makeModels({ user });

    const out = await deleteAccount({ userId, confirmEmail: ' ME@example.com ', password: 'pw-123456' }, models);

    expect(out.deleted).toEqual({ jobs: 2, runs: 3, results: 40 });
    expect(calls).toEqual(
      expect.arrayContaining([
        ['Result', { userId }],
        ['JobRun', { userId }],
        ['Job', { userId }],
        ['User', { _id: userId }],
      ])
    );
  });

  it('allows OAuth-only accounts (no password) with email confirmation alone', async () => {
    const { models } = makeModels({ user: { _id: userId, email: 'oauth@example.com' } });
    await expect(deleteAccount({ userId, confirmEmail: 'oauth@example.com' }, models)).resolves.toBeDefined();
    expect(models.User.deleteOne).toHaveBeenCalled();
  });

  it('refuses when the typed email does not match, deleting nothing', async () => {
    const { models } = makeModels({ user: { _id: userId, email: 'me@example.com' } });
    await expect(deleteAccount({ userId, confirmEmail: 'other@example.com' }, models)).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
    });
    expect(models.User.deleteOne).not.toHaveBeenCalled();
    expect(models.Result.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a wrong or missing password with a 400 (so the session is not ended)', async () => {
    const user = { _id: userId, email: 'me@example.com', passwordHash: await bcrypt.hash('right-pass', 4) };
    for (const password of [undefined, 'wrong-pass']) {
      const { models } = makeModels({ user });
      const err = await deleteAccount({ userId, confirmEmail: 'me@example.com', password }, models).catch((e) => e);
      expect(err.statusCode).toBe(400);
      expect(models.User.deleteOne).not.toHaveBeenCalled();
    }
  });

  it('refuses while a scrape run is active, so no results are written for a deleted user', async () => {
    const { models } = makeModels({
      user: { _id: userId, email: 'me@example.com' },
      activeRun: { _id: 'run1', status: 'running' },
    });
    await expect(deleteAccount({ userId, confirmEmail: 'me@example.com' }, models)).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(models.Job.deleteMany).not.toHaveBeenCalled();
  });

  it('validates the request body', () => {
    expect(deleteAccountSchema.safeParse({ confirmEmail: 'me@example.com' }).success).toBe(true);
    expect(deleteAccountSchema.safeParse({}).success).toBe(false);
    expect(deleteAccountSchema.safeParse({ confirmEmail: 'not-an-email' }).success).toBe(false);
  });
});

describe('Request logging data minimisation', () => {
  it('redacts Authorization and Cookie headers using the same pino-http options as app.js', async () => {
    // Read the redact paths from app.js so this test tracks the real configuration
    const { readFile } = await import('fs/promises');
    const appSrc = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
    const paths = [...appSrc.matchAll(/'(req\.headers\.[a-z]+)'/g)].map((m) => m[1]);
    expect(paths).toEqual(expect.arrayContaining(['req.headers.authorization', 'req.headers.cookie']));

    let output = '';
    const sink = new Writable({
      write(chunk, _enc, cb) {
        output += chunk.toString();
        cb();
      },
    });
    const middleware = pinoHttp({ logger: pino(sink), redact: { paths, censor: '[REDACTED]' } });

    const req = {
      method: 'GET',
      url: '/jobs',
      headers: { authorization: 'Bearer secret.jwt.token', cookie: 'sid=abc', 'user-agent': 'test' },
      socket: { remoteAddress: '127.0.0.1' },
    };
    const res = new (await import('events')).EventEmitter();
    res.statusCode = 200;
    res.getHeaders = () => ({});
    res.setHeader = () => {};
    middleware(req, res, () => {});
    res.emit('finish');
    await new Promise((r) => setImmediate(r));

    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain('secret.jwt.token');
    expect(output).not.toContain('sid=abc');
  });
});
