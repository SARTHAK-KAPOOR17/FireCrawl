import crypto from 'crypto';
import * as cheerio from 'cheerio';
import {
  Job,
  JobRun,
  Result,
  ErrorCodes,
  NoDataExtractedError,
  AiQuotaExceededError,
} from '@scraper/shared';
import { scrape as defaultScrape } from './scrapers/staticScraper.js';
import { recordOutcomeAndFinalizeRun as defaultRecordOutcome } from './services/runTracker.js';
import { checkRobotsAllowed } from './services/robotsChecker.js';
import { acquireDomainRateLimit } from './services/rateLimiter.js';
import { getResultWriter } from './services/resultWriter.js';
import { getRedisClient } from './config/redis.js';
import { defaultEventPublisher } from './services/eventPublisher.js';
import { classifyError } from './exceptions/classifyError.js';
import { applyRetryPolicy } from './exceptions/retryPolicy.js';
import { executeAiFallback as defaultExecuteAiFallback } from './services/aiFallbackService.js';
import { logger } from './utils/logger.js';
import { extractWithCheerio, extractItems, applyFieldTypes, toEntries } from './extraction.js';
import { fetchHtml } from './services/pageFetcher.js';
import { crawlFromPage as defaultCrawlFromPage } from './crawler.js';
import { createBrowserFetcher } from './services/browserFetcher.js';
import { getProxyPool } from './services/proxyPool.js';
import { htmlToMarkdown } from './markdown.js';
import { extractListWithHealing } from './listHealing.js';
import { startPageRole } from '@scraper/shared';

// Re-exported for existing callers and tests
export { extractWithCheerio, extractItems } from './extraction.js';

/**
 * Chooses how a page is fetched for a job (extra options for fetchHtml).
 * Static jobs use the default SSRF-guarded HTTP fetch; dynamic jobs render the
 * page in a headless browser and cache separately from static fetches.
 */
export function fetchStrategyFor(jobData = {}, { proxyPool = getProxyPool() } = {}) {
  const strategy = jobData.useProxy ? { proxyPool } : {};
  if (jobData.mode === 'dynamic') {
    return {
      ...strategy,
      fetcher: createBrowserFetcher({ waitForSelector: jobData.waitForSelector || null }),
      cacheNamespace: 'dynamic',
    };
  }
  return strategy;
}

function hashData(data) {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export async function processScrapeJob(
  job,
  {
    scrapeFn = defaultScrape,
    recordOutcomeFn = defaultRecordOutcome,
    models = { Job, JobRun, Result },
    redis = getRedisClient(),
    resultWriter = getResultWriter(),
    checkRobotsFn = checkRobotsAllowed,
    rateLimiterFn = acquireDomainRateLimit,
    executeAiFallbackFn = defaultExecuteAiFallback,
    crawlFn = defaultCrawlFromPage,
  } = {}
) {
  const { jobId, runId, userId, url, selectors, forceRefresh = false } = job.data;
  const log = logger.child({ jobId, runId, url, attempt: job.attemptsMade + 1 });

  // A cancelled run's remaining pages are dropped without fetching anything
  try {
    const run = models.JobRun?.findById ? await models.JobRun.findById(runId) : null;
    if (run && run.status === 'cancelled') {
      log.info('Run was cancelled; skipping page');
      return { outcome: null, skipReason: 'cancelled', cacheHit: false };
    }
  } catch (_) {}

  try {
    const transitioned = await models.Job.findOneAndUpdate(
      { _id: jobId, status: 'queued' },
      { status: 'running' }
    );
    if (transitioned) {
      const totalUrls = job.data?.totalUrls || (transitioned.urls ? transitioned.urls.length : 1);
      await defaultEventPublisher.publishRunStarted({
        userId: userId ? userId.toString() : '',
        jobId: jobId.toString(),
        runId: runId.toString(),
        totalUrls,
      });
    }
  } catch (_) {}

  let outcome = null;
  let skipReason = null;
  let finalError = null;
  let isCacheHit = false;

  try {
    // 1-3. Cache, robots.txt, rate limit, then the SSRF-guarded fetch
    const fetched = await fetchHtml({
      url,
      redis,
      forceRefresh,
      checkRobotsFn,
      rateLimiterFn,
      ...fetchStrategyFor(job.data),
    });
    const html = fetched.html;
    if (fetched.cacheHit) {
      // Counted once, together with the page's outcome (recordOutcome increments cacheHits)
      isCacheHit = true;
      log.info('HTML cache hit');
    }

    // Crawling: queue the pages this one leads to before recording its outcome,
    // so the run's page total grows before this page counts as done.
    const crawl = job.data?.crawl;
    const pageRole = crawl?.enabled ? job.data.pageRole || startPageRole(crawl) : 'extract';
    if (crawl?.enabled) {
      await crawlFn({ jobData: job.data, role: pageRole, html, pageUrl: fetched.finalUrl, redis, models });
    }
    const navigationOnly = pageRole !== 'extract';

    // Markdown of the page's main content, for jobs that ask for it
    const outputFormat = job.data?.outputFormat || 'fields';
    const pageMarkdown = !navigationOnly && outputFormat !== 'fields' ? htmlToMarkdown(html, fetched.finalUrl) : null;

    // Each entry becomes one Result: a single entry for whole-page jobs, one per
    // matched container for jobs with an itemSelector.
    let items = [];
    let fieldTypes = job.data?.fieldTypes || null;

    if (navigationOnly) {
      // Listing pages and sitemaps only lead to other pages: nothing to extract
    } else if (outputFormat === 'markdown') {
      if (!pageMarkdown?.markdown) {
        throw new NoDataExtractedError('The page has no readable content to convert to Markdown');
      }
      items = [{ data: {}, extractedBy: {}, itemIndex: null }];
    } else if (scrapeFn !== defaultScrape) {
      const data = (await scrapeFn({ url, selectors, html })) || {};
      const extractedBy = {};
      for (const k of Object.keys(data)) {
        extractedBy[k] = 'selector';
      }
      items = [{ data, extractedBy, itemIndex: null }];
    } else {
      let jobDoc = null;
      try {
        if (models?.Job?.findById) {
          jobDoc = await models.Job.findById(jobId);
        }
      } catch (_) {}

      const hasAiFallback = Boolean(jobDoc?.aiFallback ?? job.data?.aiFallback);
      const suggestedSelectors =
        jobDoc?.suggestedSelectors instanceof Map
          ? Object.fromEntries(jobDoc.suggestedSelectors)
          : jobDoc?.suggestedSelectors || {};

      if (jobDoc?.fieldTypes) fieldTypes = jobDoc.fieldTypes;

      const $ = cheerio.load(html);
      const selectorEntries = toEntries(selectors);

      const itemSelector = (jobDoc?.itemSelector ?? job.data?.itemSelector) || null;

      if (itemSelector) {
        // Saved selectors for list jobs are relative to one item
        items = await extractListWithHealing({
          $,
          itemSelector,
          selectorEntries,
          suggestedSelectors,
          aiFallback: hasAiFallback,
          log,
          runAi: ({ missingFields, html: itemHtml }) =>
            executeAiFallbackFn({
              jobId,
              runId,
              userId,
              url,
              originalHtml: itemHtml,
              missingFields,
              selectors,
              models,
              redis,
            }),
        });
      } else {
        const data = {};
        const extractedBy = {};

        // (a) Rule-based Cheerio with user selectors first
        for (const [field, rawSelector] of selectorEntries) {
          const val = extractWithCheerio($, rawSelector);
          if (val !== null) {
            data[field] = val;
            extractedBy[field] = 'selector';
          } else {
            data[field] = null;
          }
        }

        // (b) Suggested selectors for missing fields
        for (const [field, val] of Object.entries(data)) {
          if (val === null && suggestedSelectors[field]?.selector) {
            const suggestedVal = extractWithCheerio($, suggestedSelectors[field].selector);
            if (suggestedVal !== null) {
              data[field] = suggestedVal;
              extractedBy[field] = 'suggested';
            }
          }
        }

        // (c) AI fallback for remaining missing fields
        const missingFields = Object.keys(data).filter((f) => data[f] === null);
        if (missingFields.length > 0 && hasAiFallback) {
          try {
            const aiResult = await executeAiFallbackFn({
              jobId,
              runId,
              userId,
              url,
              originalHtml: html,
              missingFields,
              selectors,
              models,
              redis,
            });

            if (aiResult?.values) {
              for (const field of missingFields) {
                if (aiResult.values[field] !== undefined && aiResult.values[field] !== null) {
                  data[field] = aiResult.values[field];
                  extractedBy[field] = 'ai';
                }
              }
            }
          } catch (aiErr) {
            if (aiErr instanceof AiQuotaExceededError) {
              log.warn({ userId, runId }, 'AI quota exceeded; skipping AI fallback');
            } else {
              log.warn({ err: aiErr.message, code: aiErr.code }, 'AI extraction failed');
            }

            const hasAnyData = Object.values(data).some((v) => v !== null);
            if (!hasAnyData) {
              throw aiErr;
            }
          }
        }

        const hasAnyData = Object.values(data).some((v) => v !== null);
        if (!hasAnyData) {
          throw new NoDataExtractedError('Page returned no data for all fields');
        }
        items = [{ data, extractedBy, itemIndex: null }];
      }
    }

    // Convert values to their field types (numbers, absolute URLs, ISO dates)
    if (fieldTypes) {
      items = items.map((item) => ({ ...item, data: applyFieldTypes(item.data, fieldTypes, fetched.finalUrl) }));
    }

    // 4. Batched write to database (all items from this page share scrapedAt)
    const scrapedAt = new Date();
    const writeResults = await Promise.all(
      items.map(({ data, extractedBy, itemIndex }) =>
        resultWriter.add({
          jobId,
          userId,
          url,
          data,
          meta: pageMarkdown
            ? { extractedBy, title: pageMarkdown.title, markdownTruncated: pageMarkdown.truncated }
            : { extractedBy },
          itemIndex,
          runId,
          ...(pageMarkdown ? { markdown: pageMarkdown.markdown, markdownChars: pageMarkdown.markdown.length } : {}),
          // Markdown is part of what "changed" means for jobs that store it
          contentHash: hashData(pageMarkdown ? { data, markdown: pageMarkdown.markdown } : data),
          scrapedAt,
        })
      )
    );

    const insertedCount = writeResults.filter((r) => r !== 'duplicate').length;
    if (navigationOnly) {
      outcome = 'skipped';
      skipReason = 'navigation';
      log.info({ role: pageRole }, 'Crawl navigation page processed');
    } else if (insertedCount === 0) {
      outcome = 'skipped';
      skipReason = 'duplicate';
      log.info({ items: items.length }, 'Duplicate content detected; marked as skipped');
    } else {
      outcome = 'scraped';
      log.info({ items: items.length, inserted: insertedCount }, 'Successfully scraped and stored result');
    }
  } catch (rawErr) {
    const err = classifyError(rawErr);

    if (err.code === ErrorCodes.ROBOTS_DISALLOWED) {
      outcome = 'skipped';
      skipReason = 'robots';
      log.info({ url }, 'URL disallowed by robots.txt; marked as skipped');
    } else {
      const maxAttempts = job.opts?.attempts || 3;
      const isTerminalAttempt = !err.retryable || job.attemptsMade + 1 >= maxAttempts;

      if (isTerminalAttempt) {
        outcome = 'failed';
        finalError = err;
        log.error({ err: err.message, code: err.code }, 'Scrape job terminal failure');
      } else {
        applyRetryPolicy(err, { jobId, runId, url });
      }
    }
  }

  // 5. Await add() promise BEFORE recording terminal outcome in runTracker
  if (outcome) {
    await recordOutcomeFn({
      jobId,
      runId,
      url,
      outcome,
      skipReason,
      cacheHit: isCacheHit,
      error: finalError,
      userId,
      models,
    });
  }

  if (finalError && !finalError.retryable) {
    applyRetryPolicy(finalError, { jobId, runId, url });
  }

  return { outcome, skipReason, cacheHit: isCacheHit };
}
