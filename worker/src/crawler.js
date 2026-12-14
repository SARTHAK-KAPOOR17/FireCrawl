import * as cheerio from 'cheerio';
import { Queue } from 'bullmq';
import {
  QUEUE_NAME,
  JobRun,
  MAX_CRAWL_PAGES,
  DEFAULT_CRAWL_PAGES,
  crawlSeenKey,
  CRAWL_SEEN_TTL_SECONDS,
  normalizeCrawlUrl,
} from '@scraper/shared';
import { redisConnection } from './config/redis.js';
import { logger } from './utils/logger.js';

let scrapeQueue = null;
function getScrapeQueue() {
  if (!scrapeQueue) scrapeQueue = new Queue(QUEUE_NAME, { connection: redisConnection });
  return scrapeQueue;
}

function sameSite(a, b) {
  try {
    return new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
  } catch {
    return false;
  }
}

/** Absolute, same-site, de-duplicated hrefs of elements matching a selector. */
export function collectLinks($, selector, pageUrl) {
  if (!selector) return [];
  let els;
  try {
    els = $(selector);
  } catch {
    return []; // invalid selector: nothing to follow
  }
  const out = new Set();
  els.each((_, el) => {
    // Accept the link itself or a container holding one
    const node = $(el);
    const href = node.attr('href') ?? node.find('a[href]').first().attr('href');
    if (!href) return;
    const abs = normalizeCrawlUrl(href, pageUrl);
    if (abs && sameSite(abs, pageUrl) && abs !== normalizeCrawlUrl(pageUrl)) out.add(abs);
  });
  return [...out];
}

/** Reads a sitemap or sitemap index. Entries on other sites are ignored. */
export function parseSitemap(xml, sitemapUrl) {
  const $ = cheerio.load(xml, { xmlMode: true });
  const locs = $('loc')
    .map((_, el) => $(el).text())
    .get()
    .map((u) => normalizeCrawlUrl(u, sitemapUrl))
    .filter((u) => u && sameSite(u, sitemapUrl));
  const isIndex = $('sitemapindex').length > 0;
  return isIndex ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] };
}

/**
 * Works out which URLs a page leads to, by its role:
 *  - sitemap  -> its entries (extract) and child sitemaps (sitemap)
 *  - navigate -> next page (navigate) and followed links (extract)
 *  - extract  -> next page (extract), only when no link selector is set
 */
export function discoverTargets({ html, pageUrl, role, crawl }) {
  if (role === 'sitemap') {
    const { pages, sitemaps } = parseSitemap(html, pageUrl);
    return [...sitemaps.map((url) => ({ url, role: 'sitemap' })), ...pages.map((url) => ({ url, role: 'extract' }))];
  }
  const $ = cheerio.load(html);
  if (role === 'navigate') {
    return [
      ...collectLinks($, crawl.nextPageSelector, pageUrl).map((url) => ({ url, role: 'navigate' })),
      ...collectLinks($, crawl.linkSelector, pageUrl).map((url) => ({ url, role: 'extract' })),
    ];
  }
  if (!crawl.linkSelector) {
    return collectLinks($, crawl.nextPageSelector, pageUrl).map((url) => ({ url, role: 'extract' }));
  }
  return [];
}

/**
 * Reserves room in the run for up to `wanted` more pages without passing the
 * crawl's page limit. Optimistic: retries if another worker changed the total.
 * Returns how many pages were reserved.
 */
export async function reservePages({ runId, wanted, maxPages, models }) {
  for (let attempt = 0; attempt < 8 && wanted > 0; attempt++) {
    const run = await models.JobRun.findById(runId);
    if (!run || run.status !== 'running') return 0;
    const room = maxPages - (run.totalUrls || 0);
    if (room <= 0) return 0;
    const k = Math.min(room, wanted);
    const updated = await models.JobRun.findOneAndUpdate(
      { _id: runId, status: 'running', totalUrls: run.totalUrls },
      { $inc: { totalUrls: k } },
      { returnDocument: 'after' }
    );
    if (updated) return k;
  }
  return 0;
}

/**
 * Discovers the pages this page leads to and queues the new ones as part of the
 * same run. Must finish before this page's own outcome is recorded, so the run
 * never looks complete while pages are still being added.
 *
 * @returns {Promise<number>} pages queued
 */
export async function crawlFromPage({
  jobData,
  role,
  html,
  pageUrl,
  redis,
  models = { JobRun },
  enqueue = (jobs) => getScrapeQueue().addBulk(jobs),
}) {
  const crawl = jobData.crawl;
  const maxPages = Math.min(crawl.maxPages || DEFAULT_CRAWL_PAGES, MAX_CRAWL_PAGES);
  const targets = discoverTargets({ html, pageUrl, role, crawl });
  if (targets.length === 0 || !redis) return 0;

  // Keep only URLs not yet seen in this run (start URLs were added by the API)
  const key = crawlSeenKey(jobData.runId);
  const pipeline = redis.pipeline();
  for (const t of targets) pipeline.sadd(key, t.url);
  pipeline.expire(key, CRAWL_SEEN_TTL_SECONDS);
  const replies = await pipeline.exec();
  const fresh = targets.filter((_, i) => replies[i]?.[1] === 1);
  if (fresh.length === 0) return 0;

  const reserved = await reservePages({ runId: jobData.runId, wanted: fresh.length, maxPages, models });
  if (reserved === 0) {
    logger.info({ runId: jobData.runId, maxPages }, 'Crawl page limit reached; not following more links');
    return 0;
  }
  const chosen = fresh.slice(0, reserved);

  const { pageRole: _r, url: _u, ...base } = jobData;
  const jobs = chosen.map((t) => ({
    name: `crawl-${jobData.runId}`,
    data: { ...base, url: t.url, pageRole: t.role },
    opts: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  }));

  try {
    await enqueue(jobs);
  } catch (err) {
    // Give the reservation back so the run can still finish
    await models.JobRun.findByIdAndUpdate(jobData.runId, { $inc: { totalUrls: -reserved } });
    throw err;
  }
  logger.info({ runId: jobData.runId, from: pageUrl, queued: reserved }, 'Crawl queued new pages');
  return reserved;
}

export async function closeCrawler() {
  if (scrapeQueue) await scrapeQueue.close();
  scrapeQueue = null;
}
