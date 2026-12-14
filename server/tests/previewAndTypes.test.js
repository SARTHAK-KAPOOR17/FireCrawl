import { describe, it, expect, jest } from '@jest/globals';
import { parseNumber, normalizeValue, applyFieldTypes } from '../../worker/src/extraction.js';
import { runPreview, PREVIEW_ITEM_LIMIT } from '../../worker/src/preview.js';
import { previewSelectors } from '../src/modules/jobs/jobs.preview.js';
import { previewSchema, createJobSchema } from '../src/modules/jobs/jobs.validation.js';

describe('Field types', () => {
  it.each([
    ['£51.77', 51.77],
    ['1,234.50', 1234.5],
    ['1.234,50 €', 1234.5],
    ['12,50', 12.5],
    ['1,234', 1234],
    ['1.234.567', 1234567],
    ['-12%', -12],
    ['Rating: 4 of 5', 4],
    ['In stock (22 available)', 22],
  ])('parseNumber(%p) = %p', (raw, expected) => {
    expect(parseNumber(raw)).toBe(expected);
  });

  it('returns null when there is no number', () => {
    expect(parseNumber('n/a')).toBeNull();
  });

  it('keeps the original text when a value cannot be converted', () => {
    expect(normalizeValue('n/a', 'number')).toBe('n/a');
    expect(normalizeValue('someday', 'date')).toBe('someday');
  });

  it('makes relative URLs absolute against the page URL and rejects other schemes', () => {
    const base = 'https://books.toscrape.com/catalogue/page-2.html';
    expect(normalizeValue('a-book_1/index.html', 'url', base)).toBe(
      'https://books.toscrape.com/catalogue/a-book_1/index.html'
    );
    expect(normalizeValue('javascript:alert(1)', 'url', base)).toBe('javascript:alert(1)');
  });

  it('converts dates to ISO strings', () => {
    expect(normalizeValue('2026-03-01T10:00:00Z', 'date')).toBe('2026-03-01T10:00:00.000Z');
  });

  it('applies types only to listed fields and leaves nulls alone', () => {
    expect(applyFieldTypes({ p: '£2.50', t: '£2.50', n: null }, { p: 'number', n: 'number' })).toEqual({
      p: 2.5,
      t: '£2.50',
      n: null,
    });
  });

  it('validates field types in the job schema', () => {
    const base = { name: 'x', urls: ['https://example.com/'], selectors: { a: 'h1' } };
    expect(createJobSchema.safeParse({ ...base, fieldTypes: { a: 'number' } }).success).toBe(true);
    expect(createJobSchema.safeParse({ ...base, fieldTypes: { a: 'banana' } }).success).toBe(false);
  });
});

const LIST = `<ul>${Array.from({ length: 25 }, (_, i) => `<li><a href="/p/${i}">Item ${i}</a><b>$${i}.50</b></li>`).join('')}</ul>`;

describe('Selector preview (worker side)', () => {
  const fetchHtmlFn = jest.fn(async () => ({ html: LIST, cacheHit: false, finalUrl: 'https://shop.example/list' }));

  it('returns typed records, capped, with per-field hit counts', async () => {
    const out = await runPreview(
      {
        url: 'https://shop.example/list',
        itemSelector: 'li',
        selectors: { name: 'a', link: 'a@href', price: 'b', none: '.missing' },
        fieldTypes: { link: 'url', price: 'number' },
      },
      { fetchHtmlFn }
    );
    expect(out.ok).toBe(true);
    expect(out.totalMatched).toBe(25);
    expect(out.records).toHaveLength(PREVIEW_ITEM_LIMIT);
    expect(out.records[3]).toEqual({ name: 'Item 3', link: 'https://shop.example/p/3', price: 3.5, none: null });
    expect(out.fieldHits.none).toBe(0);
    expect(out.fieldHits.name).toBe(PREVIEW_ITEM_LIMIT);
  });

  it('reports fetch failures instead of throwing', async () => {
    const failing = jest.fn(async () => {
      const e = new Error('Disallowed by robots.txt');
      e.code = 'ROBOTS_DISALLOWED';
      throw e;
    });
    const out = await runPreview({ url: 'https://x.example/', selectors: { a: 'h1' } }, { fetchHtmlFn: failing });
    expect(out.ok).toBe(false);
    expect(out.error.message).toMatch(/robots/i);
  });
});

describe('Selector preview (API side)', () => {
  function fakeRedis() {
    const counts = new Map();
    return {
      incr: jest.fn(async (k) => {
        counts.set(k, (counts.get(k) || 0) + 1);
        return counts.get(k);
      }),
      expire: jest.fn(),
    };
  }

  it('queues a preview job and returns the worker’s answer', async () => {
    const answer = { ok: true, records: [] };
    const job = { waitUntilFinished: jest.fn(async () => answer) };
    const queue = { add: jest.fn(async () => job) };
    const out = await previewSelectors(
      { userId: 'u1', data: { url: 'https://a.example/', selectors: { t: 'h1' } } },
      { redis: fakeRedis(), queueBundle: { queue, events: {} } }
    );
    expect(out).toBe(answer);
    expect(queue.add).toHaveBeenCalledWith('preview', expect.objectContaining({ url: 'https://a.example/' }), expect.any(Object));
  });

  it('rate-limits previews per user', async () => {
    const redis = fakeRedis();
    const queue = { add: jest.fn(async () => ({ waitUntilFinished: async () => ({ ok: true }) })) };
    const call = () =>
      previewSelectors({ userId: 'u2', data: { url: 'https://a.example/', selectors: { t: 'h1' } } }, { redis, queueBundle: { queue, events: {} } });
    for (let i = 0; i < 30; i++) await call();
    await expect(call()).rejects.toMatchObject({ statusCode: 429 });
  });

  it('turns a worker timeout into a clear 504', async () => {
    const queue = {
      add: jest.fn(async () => ({
        waitUntilFinished: async () => {
          throw new Error('Job wait preview timed out before finishing, no finish notification arrived after 30000ms');
        },
      })),
    };
    await expect(
      previewSelectors({ userId: 'u3', data: { url: 'https://a.example/', selectors: { t: 'h1' } } }, { redis: fakeRedis(), queueBundle: { queue, events: {} } })
    ).rejects.toMatchObject({ statusCode: 504 });
  });

  it('validates preview input, including SSRF-unsafe URLs', () => {
    expect(previewSchema.safeParse({ url: 'https://a.example/', selectors: { t: 'h1' } }).success).toBe(true);
    expect(previewSchema.safeParse({ url: 'http://169.254.169.254/', selectors: { t: 'h1' } }).success).toBe(false);
    expect(previewSchema.safeParse({ url: 'https://a.example/', selectors: {} }).success).toBe(false);
  });
});
