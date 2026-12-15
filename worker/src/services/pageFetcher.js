import { safeGet } from './safeHttp.js';
import { getCachedHtml, setCachedHtml } from './htmlCache.js';
import { checkRobotsAllowed } from './robotsChecker.js';
import { acquireDomainRateLimit, extractDomain } from './rateLimiter.js';
import { pickUserAgent } from './proxyPool.js';
import { AppError } from '@scraper/shared';

// Connection-level failures that point at the proxy rather than the target
const PROXY_FAILURE_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND', 'EPROTO']);
export function isProxyFailure(err) {
  return PROXY_FAILURE_CODES.has(err?.code) || err?.response?.status === 407 || /proxy|tunnel/i.test(err?.message || '');
}

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 FireCrawl/1.0';

/**
 * Fetches a page's HTML the polite, safe way, in this order:
 *  1. Redis HTML cache (unless forceRefresh)
 *  2. robots.txt check
 *  3. per-domain rate limit
 *  4. the network fetch itself (SSRF-guarded static request by default)
 * and caches successful responses.
 *
 * `fetcher` performs step 4 and lets other strategies (headless browser,
 * proxies) reuse steps 1-3 unchanged. It receives { url, userAgent } and returns
 * { html, status, finalUrl }.
 *
 * @returns {Promise<{ html: string, cacheHit: boolean, status: number|null, finalUrl: string }>}
 */
export async function fetchHtml({
  url,
  redis,
  forceRefresh = false,
  cacheNamespace = '',
  checkRobotsFn = checkRobotsAllowed,
  rateLimiterFn = acquireDomainRateLimit,
  fetcher = staticFetch,
  userAgent = pickUserAgent() || process.env.USER_AGENT || DEFAULT_USER_AGENT,
  proxyPool = null,
}) {
  // Different fetch strategies can return different HTML for the same URL
  // (a static fetch vs. a JavaScript-rendered page), so they cache separately.
  const cacheKeyUrl = cacheNamespace ? `${cacheNamespace}:${url}` : url;

  if (!forceRefresh && redis) {
    const cached = await getCachedHtml(redis, cacheKeyUrl, { forceRefresh });
    if (cached) {
      return { html: cached, cacheHit: true, status: null, finalUrl: url };
    }
  }

  await checkRobotsFn(url, { redis });
  await rateLimiterFn(redis, extractDomain(url));

  // A job that asked for a proxy is never fetched directly (that would reveal the worker's address)
  let proxy = null;
  if (proxyPool) {
    proxy = proxyPool.next();
    if (!proxy) {
      throw new AppError('This job uses a proxy, but no proxies are configured on the worker (PROXY_URLS).', {
        code: 'PROXY_NOT_CONFIGURED',
        statusCode: 503,
        retryable: false,
      });
    }
  }

  let fetched;
  try {
    fetched = await fetcher({ url, userAgent, proxy });
  } catch (err) {
    if (proxy && isProxyFailure(err)) proxyPool.markBad(proxy);
    throw err;
  }
  const { html, status, finalUrl } = fetched;

  if (redis) {
    await setCachedHtml(redis, cacheKeyUrl, html, { status });
  }
  return { html, cacheHit: false, status, finalUrl: finalUrl || url };
}

/** Plain HTTP fetch through the SSRF-guarded client. */
export async function staticFetch({ url, userAgent, proxy }) {
  const response = await safeGet(url, {
    timeout: 10000,
    headers: { 'User-Agent': userAgent },
    ...(proxy ? { viaProxy: proxy } : {}),
  });
  const html = typeof response.data === 'string' ? response.data : String(response.data || '');
  return { html, status: response.status, finalUrl: response.finalUrl || response.request?.res?.responseUrl || url };
}
