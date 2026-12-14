// Helpers shared by the API (which seeds a crawl) and the worker (which extends it)

export const MAX_CRAWL_PAGES = 1000;
export const DEFAULT_CRAWL_PAGES = 100;

/** Redis set of URLs already queued in a run, so each page is fetched once. */
export const crawlSeenKey = (runId) => `crawl:seen:${runId}`;
export const CRAWL_SEEN_TTL_SECONDS = 24 * 60 * 60;

/**
 * Canonical form used for de-duplication: absolute http(s) URL without the
 * #fragment. Returns null for anything else (mailto:, javascript:, garbage).
 */
export function normalizeCrawlUrl(href, baseUrl) {
  try {
    const u = new URL(String(href).trim(), baseUrl || undefined);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

/**
 * The role a start URL plays in a crawl:
 *  - 'sitemap'  : an XML sitemap whose entries are queued
 *  - 'navigate' : a listing page; links are followed, nothing extracted
 *  - 'extract'  : a page data is extracted from
 */
export function startPageRole(crawl) {
  if (!crawl?.enabled) return 'extract';
  if (crawl.sitemap) return 'sitemap';
  if (crawl.linkSelector) return 'navigate';
  return 'extract';
}
