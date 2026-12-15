import { describe, it, expect, afterEach, jest } from '@jest/globals';
import * as cheerio from 'cheerio';
import { Result, ErrorCodes } from '@scraper/shared';
import { processScrapeJob, extractItems } from '../../worker/src/processor.js';
import { createJobSchema } from '../src/modules/jobs/jobs.validation.js';

const LISTING_HTML = `
<html><body>
  <h1>Catalogue</h1>
  <article class="card" data-sku="A1">
    <h3><a href="/a" title="Alpha Book">Alpha…</a></h3>
    <p class="price">£10.00</p>
  </article>
  <article class="card" data-sku="B2">
    <h3><a href="/b" title="Beta Book">Beta…</a></h3>
    <p class="price">£20.00</p>
  </article>
  <article class="card" data-sku="C3">
    <h3><a href="/c" title="Gamma Book">Gamma…</a></h3>
  </article>
  <article class="card"></article>
</body></html>`;

function makeJob(data) {
  return {
    data: {
      jobId: 'job_items',
      runId: 'run_items',
      userId: 'user_items',
      url: 'https://example.com/catalogue',
      forceRefresh: false,
      ...data,
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
  };
}

function runWith(job, { html = LISTING_HTML, writer, jobDoc = null } = {}) {
  const recordOutcomeFn = jest.fn();
  const resultWriter = writer || { add: jest.fn(async () => 'inserted') };
  const promise = processScrapeJob(job, {
    redis: { get: jest.fn(async () => html), set: jest.fn() },
    resultWriter,
    checkRobotsFn: jest.fn(),
    rateLimiterFn: jest.fn(),
    recordOutcomeFn,
    models: {
      Job: { findOneAndUpdate: jest.fn(), findById: jest.fn(async () => jobDoc) },
      JobRun: { findByIdAndUpdate: jest.fn(async () => ({})) },
      Result,
    },
  });
  return { promise, resultWriter, recordOutcomeFn };
}

describe('Multi-item extraction (itemSelector)', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('extractItems', () => {
    const $ = cheerio.load(LISTING_HTML);

    it('returns one record per container with fields scoped to that container', () => {
      const items = extractItems($, 'article.card', [
        ['title', 'h3 a@title'],
        ['price', '.price'],
      ]);

      expect(items.map((i) => i.data)).toEqual([
        { title: 'Alpha Book', price: '£10.00' },
        { title: 'Beta Book', price: '£20.00' },
        { title: 'Gamma Book', price: null },
      ]);
      expect(items.map((i) => i.itemIndex)).toEqual([0, 1, 2]);
      expect(items[2].extractedBy).toEqual({ title: 'selector' });
    });

    it('reads an attribute of the container itself when the CSS part is empty', () => {
      const items = extractItems($, 'article.card', [['sku', '@data-sku']]);
      expect(items.map((i) => i.data.sku)).toEqual(['A1', 'B2', 'C3']);
    });

    it('does not leak matches from outside the container', () => {
      const items = extractItems($, 'article.card', [['heading', 'h1']]);
      expect(items).toEqual([]);
    });

    it('rejects an invalid item selector as a non-retryable no-data error', () => {
      expect(() => extractItems($, 'article[', [['t', 'h3']])).toThrow(
        expect.objectContaining({ code: ErrorCodes.NO_DATA_EXTRACTED })
      );
    });
  });

  describe('processScrapeJob', () => {
    it('writes one result per item, in page order, sharing scrapedAt', async () => {
      const { promise, resultWriter, recordOutcomeFn } = runWith(
        makeJob({ itemSelector: 'article.card', selectors: { title: 'h3 a@title', price: '.price' } })
      );
      const result = await promise;

      expect(result.outcome).toBe('scraped');
      expect(resultWriter.add).toHaveBeenCalledTimes(3);
      const docs = resultWriter.add.mock.calls.map(([doc]) => doc);
      expect(docs.map((d) => d.itemIndex)).toEqual([0, 1, 2]);
      expect(docs.map((d) => d.data.title)).toEqual(['Alpha Book', 'Beta Book', 'Gamma Book']);
      expect(new Set(docs.map((d) => d.contentHash)).size).toBe(3);
      expect(new Set(docs.map((d) => d.scrapedAt.getTime())).size).toBe(1);
      // A page is still one outcome for run progress, however many items it yields
      expect(recordOutcomeFn).toHaveBeenCalledTimes(1);
    });

    it('prefers the itemSelector stored on the job document', async () => {
      const { promise, resultWriter } = runWith(makeJob({ selectors: { title: 'h3 a@title' } }), {
        jobDoc: { itemSelector: 'article.card', aiFallback: false },
      });
      await promise;
      expect(resultWriter.add).toHaveBeenCalledTimes(3);
    });

    it('keeps whole-page behaviour (one result, itemIndex null) without an itemSelector', async () => {
      const { promise, resultWriter } = runWith(makeJob({ selectors: { title: 'h3 a@title' } }));
      await promise;
      expect(resultWriter.add).toHaveBeenCalledTimes(1);
      expect(resultWriter.add.mock.calls[0][0]).toEqual(
        expect.objectContaining({ data: { title: 'Alpha Book' }, itemIndex: null })
      );
    });

    it('marks the page skipped as duplicate only when every item is a duplicate', async () => {
      const allDup = runWith(
        makeJob({ itemSelector: 'article.card', selectors: { title: 'h3 a@title' } }),
        { writer: { add: jest.fn(async () => 'duplicate') } }
      );
      expect(await allDup.promise).toEqual(
        expect.objectContaining({ outcome: 'skipped', skipReason: 'duplicate' })
      );

      let n = 0;
      const someNew = runWith(
        makeJob({ itemSelector: 'article.card', selectors: { title: 'h3 a@title' } }),
        { writer: { add: jest.fn(async () => (n++ === 0 ? 'inserted' : 'duplicate')) } }
      );
      expect((await someNew.promise).outcome).toBe('scraped');
    });

    it('fails the page without retrying when no item has data', async () => {
      const { promise, resultWriter, recordOutcomeFn } = runWith(
        makeJob({ itemSelector: 'li.missing', selectors: { title: 'h3' } })
      );
      const result = await promise.catch((e) => e);

      expect(resultWriter.add).not.toHaveBeenCalled();
      expect(recordOutcomeFn).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'failed',
          error: expect.objectContaining({ code: ErrorCodes.NO_DATA_EXTRACTED }),
        })
      );
      expect(result).toEqual(expect.objectContaining({ code: ErrorCodes.NO_DATA_EXTRACTED }));
    });
  });

  describe('createJobSchema', () => {
    const base = {
      name: 'List job',
      urls: ['https://example.com/catalogue'],
      selectors: { title: 'h3' },
    };

    it('accepts and trims an item selector', () => {
      const parsed = createJobSchema.parse({ ...base, itemSelector: '  article.card ' });
      expect(parsed.itemSelector).toBe('article.card');
    });

    it('normalises a missing or blank item selector to null', () => {
      expect(createJobSchema.parse(base).itemSelector).toBeNull();
      expect(createJobSchema.parse({ ...base, itemSelector: '   ' }).itemSelector).toBeNull();
    });
  });
});
