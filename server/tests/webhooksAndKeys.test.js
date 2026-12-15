import { describe, it, expect, jest } from '@jest/globals';
import { signWebhook, verifyWebhookSignature, buildRunFinishedPayload, SsrfBlockedError } from '@scraper/shared';
import { deliverWebhook, enqueueRunWebhook } from '../../worker/src/webhooks.js';
import {
  createApiKey,
  resolveApiKey,
  hashApiKey,
  revokeApiKey,
  MAX_ACTIVE_KEYS,
} from '../src/modules/apiKeys/apiKeys.service.js';
import { createJobSchema } from '../src/modules/jobs/jobs.validation.js';

describe('Webhook signatures', () => {
  const body = JSON.stringify({ event: 'run.finished' });
  it('verifies a genuine signature', () => {
    const header = signWebhook('whsec_test', body, 1_700_000_000);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature('whsec_test', body, header, { now: 1_700_000_100_000 })).toBe(true);
  });
  it('rejects a wrong secret, a changed body, and an old timestamp', () => {
    const header = signWebhook('whsec_test', body, 1_700_000_000);
    const now = 1_700_000_100_000;
    expect(verifyWebhookSignature('whsec_other', body, header, { now })).toBe(false);
    expect(verifyWebhookSignature('whsec_test', body + ' ', header, { now })).toBe(false);
    expect(verifyWebhookSignature('whsec_test', body, header, { now: now + 3_600_000 })).toBe(false);
    expect(verifyWebhookSignature('whsec_test', body, 'garbage')).toBe(false);
  });
});

function webhookModels({ webhookUrl = 'https://hooks.example/x', run = {} } = {}) {
  const job = { _id: 'j1', name: 'Books', webhookUrl, webhookSecret: 'whsec_s' };
  const runDoc = { _id: 'r1', status: 'completed', totalUrls: 2, pagesScraped: 2, ...run };
  return {
    updates: [],
    Job: { findById: jest.fn(() => ({ select: async () => job })) },
    JobRun: {
      findById: jest.fn(async () => runDoc),
      findByIdAndUpdate: jest.fn(async function (_id, u) {
        this.updates?.push?.(u);
        return null;
      }),
    },
  };
}

describe('Webhook delivery', () => {
  it('posts a signed run summary and records delivery', async () => {
    const models = webhookModels();
    const post = jest.fn(async () => ({ status: 204 }));
    const now = () => 1_700_000_000_000;
    const out = await deliverWebhook({ data: { jobId: 'j1', runId: 'r1' }, attemptsMade: 0, opts: { attempts: 5 } }, { models, post, now });
    expect(out).toEqual({ delivered: true, status: 204 });

    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe('https://hooks.example/x');
    expect(config.maxRedirects).toBe(0);
    expect(JSON.parse(body)).toMatchObject({ event: 'run.finished', runId: 'r1', status: 'completed', pages: { scraped: 2 } });
    expect(verifyWebhookSignature('whsec_s', body, config.headers['X-FireCrawl-Signature'], { now: now() })).toBe(true);
    expect(models.JobRun.findByIdAndUpdate).toHaveBeenCalledWith('r1', {
      $set: expect.objectContaining({ 'webhook.status': 'delivered', 'webhook.responseStatus': 204 }),
    });
  });

  it('treats non-2xx answers as failures to retry', async () => {
    const models = webhookModels();
    const post = jest.fn(async () => ({ status: 500 }));
    await expect(deliverWebhook({ data: { jobId: 'j1', runId: 'r1' }, attemptsMade: 1, opts: { attempts: 5 } }, { models, post })).rejects.toThrow(/HTTP 500/);
    expect(models.JobRun.findByIdAndUpdate).toHaveBeenCalledWith('r1', {
      $set: expect.objectContaining({ 'webhook.status': 'retrying', 'webhook.attempts': 2 }),
    });
  });

  it('stops retrying when the address is blocked', async () => {
    const models = webhookModels();
    const post = jest.fn(async () => {
      throw new SsrfBlockedError('internal');
    });
    await expect(deliverWebhook({ data: { jobId: 'j1', runId: 'r1' }, attemptsMade: 0, opts: { attempts: 5 } }, { models, post })).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
  });

  it('does nothing for jobs without a webhook', async () => {
    const post = jest.fn();
    const out = await deliverWebhook({ data: { jobId: 'j1', runId: 'r1' } }, { models: webhookModels({ webhookUrl: null }), post });
    expect(out).toEqual({ skipped: 'no-webhook' });
    expect(post).not.toHaveBeenCalled();
  });

  it('queues only for jobs with a webhook', async () => {
    const queue = { add: jest.fn() };
    const withHook = { Job: { findById: () => ({ select: async () => ({ webhookUrl: 'https://h.example' }) }) } };
    const without = { Job: { findById: () => ({ select: async () => ({ webhookUrl: null }) }) } };
    expect(await enqueueRunWebhook({ jobId: 'j', runId: 'r' }, { models: withHook, queue })).toBe(true);
    expect(await enqueueRunWebhook({ jobId: 'j', runId: 'r' }, { models: without, queue })).toBe(false);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('builds a payload with links to the data', () => {
    const p = buildRunFinishedPayload({ _id: 'j1', name: 'N' }, { _id: 'r1', status: 'failed', pagesFailed: 3 });
    expect(p.pages.failed).toBe(3);
    expect(p.links.compare).toBe('/jobs/j1/runs/r1/changes');
  });

  it('rejects internal webhook URLs at validation', () => {
    const base = { name: 'x', urls: ['https://example.com/'], selectors: { a: 'h1' } };
    expect(createJobSchema.safeParse({ ...base, webhookUrl: 'https://hooks.example/x' }).success).toBe(true);
    expect(createJobSchema.safeParse({ ...base, webhookUrl: 'http://127.0.0.1:5000/x' }).success).toBe(false);
  });
});

describe('API keys', () => {
  function keyModels(active = 0) {
    const stored = [];
    return {
      stored,
      ApiKey: {
        countDocuments: jest.fn(async () => active),
        create: jest.fn(async (doc) => {
          stored.push(doc);
          return { _id: 'k1', ...doc };
        }),
        findOne: jest.fn(async (q) => stored.find((d) => d.keyHash === q.keyHash) || null),
        updateOne: jest.fn(() => ({ catch: () => {} })),
        findOneAndUpdate: jest.fn(async () => null),
      },
    };
  }

  it('returns the key once and stores only its hash', async () => {
    const models = keyModels();
    const { key } = await createApiKey({ userId: 'u1', name: 'CI' }, models);
    expect(key).toMatch(/^fc_[A-Za-z0-9_-]{43}$/);
    expect(models.stored[0].keyHash).toBe(hashApiKey(key));
    expect(JSON.stringify(models.stored[0])).not.toContain(key);
    expect(models.stored[0].prefix).toBe(key.slice(0, 10));
  });

  it('resolves a valid key and ignores anything else', async () => {
    const models = keyModels();
    const { key } = await createApiKey({ userId: 'u1', name: 'CI' }, models);
    expect(await resolveApiKey(key, models)).toMatchObject({ userId: 'u1' });
    expect(await resolveApiKey('fc_nope', models)).toBeNull();
    expect(await resolveApiKey('eyJhbGciOi.jwt.token', models)).toBeNull();
  });

  it('limits active keys per user', async () => {
    await expect(createApiKey({ userId: 'u1', name: 'x' }, keyModels(MAX_ACTIVE_KEYS))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('reports revoking an unknown key as not found', async () => {
    await expect(revokeApiKey({ userId: 'u1', keyId: 'k9' }, keyModels())).rejects.toMatchObject({ statusCode: 404 });
  });
});
