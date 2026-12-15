import { describe, it, expect, jest } from '@jest/globals';
import * as cheerio from 'cheerio';
import { normalizeCrawlUrl, startPageRole, crawlSeenKey } from '@scraper/shared';
import {
  collectLinks,
  parseSitemap,
  discoverTargets,
  reservePages,
  crawlFromPage,
} from '../../worker/src/crawler.js';
import { createJobSchema } from '../src/modules/jobs/jobs.validation.js';

const LISTING = `
  <article><h3><a href="item-1/index.html#top">One</a></h3></article>
  <article><h3><a href="item-2/index.html">Two</a></h3></article>
  <article><h3><a href="item-2/index.html">Two again</a></h3></article>
  <article><h3><a href="https://other.example/x">Offsite</a></h3></article>
  <article><h3><a href="mailto:a@b.c">Mail</a></h3></article>
  <li class="next"><a href="page-2.html">next</a></li>`;
const PAGE = 'https://shop.example/catalogue/page-1.html';

describe('URL helpers', () => {
  it('normalizes URLs for de-duplication', () => {
    expect(normalizeCrawlUrl('a/b.html#frag', 'https://x.example/dir/')).toBe('https://x.example/dir/a/b.html');
    expect(normalizeCrawlUrl('javascript:void(0)', 'https://x.example/')).toBeNull();
  });

  it('assigns start-page roles', () => {
    expect(startPageRole(null)).toBe('extract');
    expect(startPageRole({ enabled: true, sitemap: true })).toBe('sitemap');
    expect(startPageRole({ enabled: true, linkSelector: 'a' })).toBe('navigate');
    expect(startPageRole({ enabled: true, nextPageSelector: '.next a' })).toBe('extract');
  });
});

describe('Link discovery', () => {
  it('keeps same-site http(s) links, absolute and de-duplicated', () => {
    const links = collectLinks(cheerio.load(LISTING), 'article h3 a', PAGE);
    expect(links).toEqual([
      'https://shop.example/catalogue/item-1/index.html',
      'https://shop.example/catalogue/item-2/index.html',
    ]);
  });

  it('accepts a container that holds the link, and ignores invalid selectors', () => {
    const $ = cheerio.load(LISTING);
    expect(collectLinks($, 'li.next', PAGE)).toEqual(['https://shop.example/catalogue/page-2.html']);
    expect(collectLinks($, '[[[', PAGE)).toEqual([]);
  });

  it('routes listing pages to more listings and to detail pages', () => {
    const crawl = { enabled: true, nextPageSelector: 'li.next a', linkSelector: 'article h3 a' };
    const out = discoverTargets({ html: LISTING, pageUrl: PAGE, role: 'navigate', crawl });
    expect(out).toContainEqual({ url: 'https://shop.example/catalogue/page-2.html', role: 'navigate' });
    expect(out.filter((t) => t.role === 'extract')).toHaveLength(2);
  });

  it('detail pages do not discover more when a link selector is set', () => {
    const crawl = { enabled: true, nextPageSelector: 'li.next a', linkSelector: 'article h3 a' };
    expect(discoverTargets({ html: LISTING, pageUrl: PAGE, role: 'extract', crawl })).toEqual([]);
  });

  it('pagination-only crawls extract from every page', () => {
    const crawl = { enabled: true, nextPageSelector: 'li.next a' };
    expect(discoverTargets({ html: LISTING, pageUrl: PAGE, role: 'extract', crawl })).toEqual([
      { url: 'https://shop.example/catalogue/page-2.html', role: 'extract' },
    ]);
  });
});

describe('Sitemaps', () => {
  it('reads page entries and skips other sites', () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://shop.example/a</loc></url><url><loc> https://www.shop.example/b </loc></url>
      <url><loc>https://evil.example/c</loc></url></urlset>`;
    expect(parseSitemap(xml, 'https://shop.example/sitemap.xml')).toEqual({
      pages: ['https://shop.example/a', 'https://www.shop.example/b'],
      sitemaps: [],
    });
  });

  it('follows sitemap indexes as further sitemaps', () => {
    const xml = `<sitemapindex><sitemap><loc>https://shop.example/s1.xml</loc></sitemap></sitemapindex>`;
    const out = discoverTargets({ html: xml, pageUrl: 'https://shop.example/sitemap.xml', role: 'sitemap', crawl: {} });
    expect(out).toEqual([{ url: 'https://shop.example/s1.xml', role: 'sitemap' }]);
  });
});

function fakeRunModel(initial) {
  const run = { _id: 'r1', status: 'running', ...initial };
  return {
    run,
    JobRun: {
      findById: jest.fn(async () => ({ ...run })),
      findOneAndUpdate: jest.fn(async (filter, update) => {
        if (run.status !== filter.status || run.totalUrls !== filter.totalUrls) return null;
        run.totalUrls += update.$inc.totalUrls;
        return { ...run };
      }),
      findByIdAndUpdate: jest.fn(async (_id, update) => {
        run.totalUrls += update.$inc.totalUrls;
        return { ...run };
      }),
    },
  };
}

function fakeRedis(seen = new Set()) {
  return {
    seen,
    pipeline() {
      const ops = [];
      return {
        sadd(_k, v) {
          ops.push(() => {
            const isNew = !seen.has(v);
            seen.add(v);
            return [null, isNew ? 1 : 0];
          });
        },
        expire() {
          ops.push(() => [null, 1]);
        },
        exec: async () => ops.map((f) => f()),
      };
    },
  };
}

describe('Page reservation', () => {
  it('never passes the page limit', async () => {
    const m = fakeRunModel({ totalUrls: 8 });
    expect(await reservePages({ runId: 'r1', wanted: 5, maxPages: 10, models: m })).toBe(2);
    expect(m.run.totalUrls).toBe(10);
    expect(await reservePages({ runId: 'r1', wanted: 5, maxPages: 10, models: m })).toBe(0);
  });

  it('reserves nothing for a cancelled run', async () => {
    const m = fakeRunModel({ totalUrls: 1, status: 'cancelled' });
    expect(await reservePages({ runId: 'r1', wanted: 5, maxPages: 10, models: m })).toBe(0);
  });
});

describe('crawlFromPage', () => {
  const crawl = { enabled: true, nextPageSelector: 'li.next a', linkSelector: 'article h3 a', maxPages: 3 };
  const jobData = { jobId: 'j1', runId: 'r1', userId: 'u1', url: PAGE, selectors: { t: 'h1' }, crawl };

  it('queues only unseen pages, within the limit, as part of the same run', async () => {
    const m = fakeRunModel({ totalUrls: 1 });
    const redis = fakeRedis(new Set(['https://shop.example/catalogue/item-1/index.html']));
    const enqueue = jest.fn(async () => {});
    const n = await crawlFromPage({ jobData, role: 'navigate', html: LISTING, pageUrl: PAGE, redis, models: m, enqueue });
    expect(n).toBe(2);
    expect(m.run.totalUrls).toBe(3);
    const queued = enqueue.mock.calls[0][0];
    expect(queued.map((j) => j.data.url)).toEqual([
      'https://shop.example/catalogue/page-2.html',
      'https://shop.example/catalogue/item-2/index.html',
    ]);
    expect(queued[0].data).toMatchObject({ runId: 'r1', jobId: 'j1', pageRole: 'navigate', crawl });
    expect(queued[1].data.pageRole).toBe('extract');
  });

  it('queues nothing on a retry of the same page', async () => {
    const m = fakeRunModel({ totalUrls: 1 });
    const redis = fakeRedis();
    const enqueue = jest.fn(async () => {});
    await crawlFromPage({ jobData, role: 'navigate', html: LISTING, pageUrl: PAGE, redis, models: m, enqueue });
    const again = await crawlFromPage({ jobData, role: 'navigate', html: LISTING, pageUrl: PAGE, redis, models: m, enqueue });
    expect(again).toBe(0);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('gives the reservation back if queueing fails', async () => {
    const m = fakeRunModel({ totalUrls: 1 });
    const enqueue = jest.fn(async () => {
      throw new Error('redis down');
    });
    await expect(
      crawlFromPage({ jobData, role: 'navigate', html: LISTING, pageUrl: PAGE, redis: fakeRedis(), models: m, enqueue })
    ).rejects.toThrow('redis down');
    expect(m.run.totalUrls).toBe(1);
  });

  it('uses the per-run seen set key', () => {
    expect(crawlSeenKey('r1')).toBe('crawl:seen:r1');
  });
});

describe('Crawl validation', () => {
  const base = { name: 'x', urls: ['https://example.com/'], selectors: { a: 'h1' } };
  it('requires something to follow when enabled', () => {
    expect(createJobSchema.safeParse({ ...base, crawl: { enabled: true } }).success).toBe(false);
    expect(createJobSchema.safeParse({ ...base, crawl: { enabled: true, linkSelector: 'a' } }).success).toBe(true);
    expect(createJobSchema.safeParse({ ...base, crawl: { enabled: false } }).success).toBe(true);
  });
  it('caps the page limit', () => {
    expect(createJobSchema.safeParse({ ...base, crawl: { enabled: true, sitemap: true, maxPages: 5000 } }).success).toBe(false);
  });
});
