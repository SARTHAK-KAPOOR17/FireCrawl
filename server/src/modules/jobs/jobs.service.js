import {
  Job,
  JobRun,
  Result,
  NotFoundError,
  ConflictError,
  ValidationError,
  EVENTS_CHANNEL,
  REALTIME_EVENTS,
  crawlSeenKey,
  CRAWL_SEEN_TTL_SECONDS,
  normalizeCrawlUrl,
  newWebhookSecret,
  WEBHOOK_QUEUE_NAME,
} from '@scraper/shared';
import { getScrapeQueue } from './jobs.queue.js';
import { logger } from '../../utils/logger.js';
import { syncJobSchedule, removeJobSchedule, getNextRunAt } from './jobs.scheduler.js';
import { getOutputProblems } from './jobs.validation.js';

/**
 * Escapes regex metacharacters so user search text is matched literally.
 * Without this, input such as "(" throws, and patterns like "(a+)+$" can make
 * MongoDB spend a very long time evaluating the query (ReDoS).
 * @param {string} text
 * @returns {string}
 */
export function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds the Result query for a job, with an optional literal (case-insensitive) search
 * across the URL and every selector field.
 */
function buildResultsQuery(job, search) {
  const query = { jobId: job._id };
  const term = typeof search === 'string' ? search.trim() : '';
  if (!term) return query;

  const searchRegex = new RegExp(escapeRegex(term), 'i');
  const orConditions = [{ url: searchRegex }];

  const selectorKeys =
    job.selectors instanceof Map
      ? Array.from(job.selectors.keys())
      : typeof job.selectors?.toJSON === 'function'
      ? Object.keys(job.selectors.toJSON())
      : Object.keys(job.selectors || {});

  for (const key of selectorKeys) {
    orConditions.push({ [`data.${key}`]: searchRegex });
  }

  query.$or = orConditions;
  return query;
}

/**
 * Start a run for a given job and enqueue its URLs to BullMQ
 */
export async function startJobRun({ jobId, userId, forceRefresh = false, queue = getScrapeQueue() }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  // Check if a run is already running
  const runningRun = await JobRun.findOne({ jobId: job._id, status: 'running' });
  if (runningRun) {
    throw new ConflictError('A run is already active for this job');
  }

  const jobRun = await JobRun.create({
    jobId: job._id,
    userId,
    status: 'running',
    totalUrls: job.urls.length,
    startedAt: new Date(),
    pagesScraped: 0,
    pagesFailed: 0,
    pagesSkipped: 0,
    cacheHits: 0,
  });

  job.status = 'queued';
  await job.save();

  const selectorsObj =
    job.selectors instanceof Map
      ? Object.fromEntries(job.selectors)
      : typeof job.selectors?.toJSON === 'function'
      ? job.selectors.toJSON()
      : job.selectors;

  const bulkJobs = job.urls.map((url, index) => ({
    name: `scrape-${job._id}-${jobRun._id}-${index}`,
    data: {
      jobId: job._id.toString(),
      runId: jobRun._id.toString(),
      userId: userId.toString(),
      url,
      selectors: selectorsObj,
      itemSelector: job.itemSelector || null,
      fieldTypes: job.fieldTypes instanceof Map ? Object.fromEntries(job.fieldTypes) : job.fieldTypes || null,
      mode: job.mode,
      forceRefresh: Boolean(forceRefresh),
      totalUrls: job.urls.length,
      aiFallback: Boolean(job.aiFallback),
      crawl: job.crawl?.enabled ? plainCrawl(job.crawl) : null,
      waitForSelector: job.waitForSelector || null,
      outputFormat: job.outputFormat || 'fields',
      useProxy: Boolean(job.useProxy),
    },
    opts: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  }));

  if (job.crawl?.enabled) {
    await seedCrawl(jobRun._id, job.urls);
  }

  try {
    await queue.addBulk(bulkJobs);
    logger.info(
      { jobId: job._id, runId: jobRun._id, count: bulkJobs.length },
      'Successfully enqueued scrape jobs'
    );
  } catch (queueErr) {
    logger.error({ err: queueErr.message, jobId: job._id, runId: jobRun._id }, 'Failed to enqueue scrape jobs');
  }

  return { jobRun, job };
}

/**
 * Create a new Job and optionally run immediately
 */
export async function createJob({ userId, data, queue }) {
  const {
    name,
    urls,
    selectors,
    itemSelector,
    mode,
    schedule,
    aiFallback,
    runNow = true,
    forceRefresh = false,
  } = data;

  const job = await Job.create({
    userId,
    name,
    urls,
    selectors,
    itemSelector: itemSelector || null,
    fieldTypes: data.fieldTypes || {},
    crawl: data.crawl || undefined,
    waitForSelector: data.waitForSelector || null,
    outputFormat: data.outputFormat || 'fields',
    webhookUrl: data.webhookUrl || null,
    useProxy: Boolean(data.useProxy),
    webhookSecret: data.webhookUrl ? newWebhookSecret() : null,
    mode: mode || 'static',
    schedule: schedule || null,
    scheduleTimezone: data.scheduleTimezone || 'UTC',
    aiFallback: Boolean(aiFallback),
    status: 'idle',
  });

  if (job.schedule) {
    await syncScheduleSafely(job);
  }

  let run = null;
  if (runNow !== false) {
    const runResult = await startJobRun({ jobId: job._id, userId, forceRefresh, queue });
    run = runResult.jobRun;
  }

  return { job, run };
}

/**
 * List paginated jobs for user
 */
export async function getJobs({ userId, page = 1, limit = 10 }) {
  const skip = (page - 1) * limit;

  const [jobs, total] = await Promise.all([
    Job.find({ userId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Job.countDocuments({ userId }),
  ]);

  return {
    jobs,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

/**
 * Get single job by ID (with ownership check)
 */
export async function getJobById({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }
  return job;
}

/**
 * Delete job and all associated Results and JobRuns
 */
export async function deleteJob({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  await removeJobSchedule(jobId);
  await Promise.all([
    Job.deleteOne({ _id: jobId }),
    Result.deleteMany({ jobId }),
    JobRun.deleteMany({ jobId }),
  ]);

  return { message: 'Job, results, and runs deleted successfully' };
}

/**
 * List all runs for a job (newest first)
 */
export async function getJobRuns({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const runs = await JobRun.find({ jobId, userId }).sort({ startedAt: -1 });
  return runs;
}

/**
 * Get latest run for a job (snapshot for realtime resync)
 */
export async function getLatestJobRun({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const latestRun = await JobRun.findOne({ jobId: job._id, userId }).sort({ startedAt: -1 });
  return latestRun;
}

/**
 * List paginated results for a job with optional search and sort
 */
export async function getJobResults({
  jobId,
  userId,
  page = 1,
  limit = 20,
  search = '',
  sort = 'desc',
}) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const query = buildResultsQuery(job, search);

  const sortOrder = sort === 'asc' ? 1 : -1;
  const skip = (page - 1) * limit;

  const [results, total] = await Promise.all([
    // Items from one page share scrapedAt, so keep them in page order
    // Markdown bodies can be large: lists carry markdownChars, the body is fetched per result
    Result.find(query).select('-markdown').sort({ scrapedAt: sortOrder, itemIndex: 1 }).skip(skip).limit(limit),
    Result.countDocuments(query),
  ]);

  return {
    results,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

/**
 * Sanitizes a single cell value for CSV export, escaping quotes, commas, newlines,
 * and neutralizing CSV formula injection by prefixing =, +, -, @, \t, \r with a single quote.
 * @param {any} val
 * @returns {string}
 */
export function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '';
  let str = typeof val === 'object' ? JSON.stringify(val) : String(val);

  // Neutralize CSV formula injection: prefix cells starting with =, +, -, @, \t, \r with a single quote
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }

  // Quote escaping: if string contains double quotes, commas, or newlines, enclose in quotes and escape internal quotes
  if (/[",\n\r]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Streams job results as CSV or JSON using Mongoose cursor
 */
export async function exportJobResults({ jobId, userId, format = 'json', search = '', res }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const query = buildResultsQuery(job, search);

  const safeFilename = (job.name || 'job')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 50);

  if (format === 'markdown') {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-pages.md"`);
    const cursor = Result.find({ ...query, markdown: { $exists: true } })
      .sort({ scrapedAt: -1 })
      .lean()
      .cursor();
    let count = 0;
    for await (const doc of cursor) {
      const title = doc.meta?.title ? `${doc.meta.title}` : doc.url;
      res.write(`${count ? '\n\n---\n\n' : ''}# ${title}\n\nSource: <${doc.url}>  \nScraped: ${new Date(doc.scrapedAt).toISOString()}\n\n${doc.markdown}\n`);
      count++;
    }
    if (count === 0) res.write('No Markdown content yet. Set the job\'s output to "Markdown" or "Both" and run it.\n');
    res.end();
    return;
  }

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-results.csv"`);

    let dataKeys =
      job.selectors instanceof Map
        ? Array.from(job.selectors.keys())
        : typeof job.selectors?.toJSON === 'function'
        ? Object.keys(job.selectors.toJSON())
        : Object.keys(job.selectors || {});

    try {
      const keysAgg = await Result.aggregate([
        { $match: query },
        { $project: { keys: { $objectToArray: '$data' } } },
        { $unwind: '$keys' },
        { $group: { _id: null, allKeys: { $addToSet: '$keys.k' } } },
      ]);
      if (keysAgg[0]?.allKeys?.length) {
        dataKeys = Array.from(new Set([...dataKeys, ...keysAgg[0].allKeys]));
      }
    } catch (_) {}

    const includeItemIndex = Boolean(job.itemSelector);
    const columns = ['url', ...(includeItemIndex ? ['itemIndex'] : []), 'scrapedAt', ...dataKeys];
    res.write(columns.map(sanitizeCsvCell).join(',') + '\n');

    const cursor = Result.find(query).sort({ scrapedAt: -1, itemIndex: 1 }).lean().cursor();
    for await (const doc of cursor) {
      const row = [
        sanitizeCsvCell(doc.url),
        ...(includeItemIndex ? [sanitizeCsvCell(doc.itemIndex)] : []),
        sanitizeCsvCell(doc.scrapedAt ? new Date(doc.scrapedAt).toISOString() : ''),
        ...dataKeys.map((k) => sanitizeCsvCell(doc.data?.[k])),
      ];
      res.write(row.join(',') + '\n');
    }
    res.end();
  } else {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-results.json"`);

    res.write('[\n');
    const cursor = Result.find(query).sort({ scrapedAt: -1, itemIndex: 1 }).lean().cursor();
    let isFirst = true;

    for await (const doc of cursor) {
      if (!isFirst) {
        res.write(',\n');
      }
      isFirst = false;
      res.write(JSON.stringify(doc));
    }

    res.write('\n]\n');
    res.end();
  }
}

let webhookQueue = null;
async function getWebhookQueue() {
  if (!webhookQueue) {
    const { Queue } = await import('bullmq');
    const { getRedisConfig } = await import('../../config/redis.js');
    const { lazyConnect, maxRetriesPerRequest, ...connection } = getRedisConfig();
    webhookQueue = new Queue(WEBHOOK_QUEUE_NAME, { connection });
  }
  return webhookQueue;
}

async function queueWebhook(data, name = 'run.finished') {
  try {
    const q = await getWebhookQueue();
    await q.add(name, { jobId: data.jobId.toString(), runId: data.runId ? data.runId.toString() : null, test: Boolean(data.test) }, {
      attempts: data.test ? 1 : 5,
      backoff: { type: 'exponential', delay: 10000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 500 },
    });
  } catch (err) {
    logger.warn({ err: err.message, jobId: data.jobId }, 'Could not queue webhook');
  }
}

/** The job's webhook URL and signing secret (owner only). */
export async function getWebhookSettings({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId }).select('+webhookSecret');
  if (!job) throw new NotFoundError('Job not found');
  return { url: job.webhookUrl || null, secret: job.webhookUrl ? job.webhookSecret : null };
}

/** Replaces the signing secret; deliveries signed with the old one stop verifying. */
export async function rotateWebhookSecret({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) throw new NotFoundError('Job not found');
  if (!job.webhookUrl) throw new ValidationError('This job has no webhook URL');
  const secret = newWebhookSecret();
  await Job.updateOne({ _id: job._id }, { $set: { webhookSecret: secret } });
  return { url: job.webhookUrl, secret };
}

/** Sends a "webhook.test" event (delivered by a worker, once, no retries). */
export async function sendTestWebhook({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) throw new NotFoundError('Job not found');
  if (!job.webhookUrl) throw new ValidationError('This job has no webhook URL');
  await queueWebhook({ jobId: job._id, test: true }, 'webhook.test');
  return { queued: true };
}

const MAX_CHANGES = 200;
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What a run stored compared with earlier versions. Results are only stored
 * when new or changed, so everything this run stored is a change:
 *  - whole-page results: field-by-field differences from the previous version
 *  - list items: counted per page as new or changed (items have no stable identity)
 */
export async function getRunChanges({ jobId, userId, runId }) {
  const run = await JobRun.findOne({ _id: runId, jobId, userId });
  if (!run) throw new NotFoundError('Run not found');

  const stored = await Result.find({ jobId, runId }).select('-markdown').sort({ url: 1, itemIndex: 1 }).limit(MAX_CHANGES + 1);
  const truncated = stored.length > MAX_CHANGES;
  const docs = stored.slice(0, MAX_CHANGES);

  const pages = [];
  const lists = new Map();
  for (const doc of docs) {
    if (typeof doc.itemIndex === 'number') {
      const entry = lists.get(doc.url) || { url: doc.url, kind: 'items', newOrChangedItems: 0, sample: [] };
      entry.newOrChangedItems++;
      if (entry.sample.length < 3) entry.sample.push(doc.data);
      lists.set(doc.url, entry);
      continue;
    }
    const prev = await Result.findOne({ jobId, url: doc.url, itemIndex: null, scrapedAt: { $lt: doc.scrapedAt } })
      .select('data markdownChars contentHash')
      .sort({ scrapedAt: -1 });
    if (!prev) {
      pages.push({ url: doc.url, kind: 'new', data: doc.data });
      continue;
    }
    const before = prev.data instanceof Map ? Object.fromEntries(prev.data) : prev.data || {};
    const after = doc.data instanceof Map ? Object.fromEntries(doc.data) : doc.data || {};
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((f) => !sameValue(before[f], after[f]))
      .map((f) => ({ field: f, before: before[f] ?? null, after: after[f] ?? null }));
    pages.push({ url: doc.url, kind: 'changed', fields, markdownChanged: fields.length === 0 && Boolean(doc.markdownChars) });
  }

  return {
    run: { _id: run._id, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt },
    summary: {
      newPages: pages.filter((p) => p.kind === 'new').length,
      changedPages: pages.filter((p) => p.kind === 'changed').length,
      listPages: lists.size,
      newOrChangedItems: [...lists.values()].reduce((n, l) => n + l.newOrChangedItems, 0),
      unchangedPages: run.duplicatesSkipped || 0,
    },
    changes: [...pages, ...lists.values()],
    truncated,
  };
}

/** One result including its Markdown body. */
export async function getJobResult({ jobId, userId, resultId }) {
  const result = await Result.findOne({ _id: resultId, jobId, userId });
  if (!result) throw new NotFoundError('Result not found');
  return result;
}

/**
 * Get AI-suggested selectors for a job
 */
export async function getJobSuggestions({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }
  const suggestedSelectors =
    job.suggestedSelectors instanceof Map
      ? Object.fromEntries(job.suggestedSelectors)
      : job.suggestedSelectors || {};

  return { suggestedSelectors };
}

/**
 * Apply selected suggested selectors to job selectors
 */
export async function applyJobSuggestions({ jobId, userId, fields }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const update = { $set: {}, $unset: {} };
  let appliedCount = 0;

  for (const field of fields) {
    const suggestion = job.suggestedSelectors?.get
      ? job.suggestedSelectors.get(field)
      : job.suggestedSelectors?.[field];

    if (suggestion && suggestion.selector) {
      update.$set[`selectors.${field}`] = suggestion.selector;
      update.$unset[`suggestedSelectors.${field}`] = '';
      appliedCount++;
    }
  }

  if (appliedCount > 0) {
    const cleanUpdate = {};
    if (Object.keys(update.$set).length > 0) cleanUpdate.$set = update.$set;
    if (Object.keys(update.$unset).length > 0) cleanUpdate.$unset = update.$unset;

    const updatedJob = await Job.findOneAndUpdate(
      { _id: jobId, userId },
      cleanUpdate,
      { returnDocument: 'after' }
    );
    return { success: true, job: updatedJob };
  }

  return { success: true, job };
}

/**
 * Clear all suggested selectors for a job
 */
export async function deleteJobSuggestions({ jobId, userId }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const updatedJob = await Job.findOneAndUpdate(
    { _id: jobId, userId },
    { $set: { suggestedSelectors: new Map() } },
    { returnDocument: 'after' }
  );

  return { success: true, suggestedSelectors: {}, job: updatedJob };
}

/**
 * Update an existing job's configuration. Refused while a run is active so the
 * worker never sees a half-changed job mid-run.
 */
export async function updateJob({ jobId, userId, data }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }
  if (job.status === 'running' || job.status === 'queued') {
    throw new ConflictError('Cancel or wait for the current run before editing this job');
  }

  const editable = ['name', 'urls', 'selectors', 'itemSelector', 'fieldTypes', 'waitForSelector', 'useProxy', 'mode', 'schedule', 'scheduleTimezone', 'aiFallback', 'crawl', 'outputFormat', 'webhookUrl'];
  for (const key of editable) {
    if (data[key] !== undefined) {
      job.set(key, data[key]);
    }
  }

  const selectorsNow = job.selectors instanceof Map ? Object.fromEntries(job.selectors) : job.selectors || {};
  const problems = getOutputProblems({
    selectors: selectorsNow,
    outputFormat: job.outputFormat,
    itemSelector: job.itemSelector,
  });
  if (problems.length) {
    throw new ValidationError(problems[0].message, problems.map((p) => ({ field: p.path[0], message: p.message })));
  }

  // A webhook needs a signing secret; keep an existing one so receivers keep working
  if (job.webhookUrl) {
    const current = await Job.findById(job._id).select('+webhookSecret');
    if (!current?.webhookSecret) job.webhookSecret = newWebhookSecret();
  }

  // Saved selectors are item-relative for list jobs and page-relative otherwise,
  // so they stop applying when the item selector changes
  if (job.isModified('itemSelector') && job.suggestedSelectors?.size) {
    job.suggestedSelectors.clear();
  }

  // Suggestions for fields that no longer exist are stale
  if (data.selectors && job.suggestedSelectors?.size) {
    for (const field of Array.from(job.suggestedSelectors.keys())) {
      if (!(field in data.selectors)) job.suggestedSelectors.delete(field);
    }
  }

  await job.save();
  if (data.schedule !== undefined || data.scheduleTimezone !== undefined) {
    await syncScheduleSafely(job);
  }
  return job;
}

function plainCrawl(crawl) {
  const c = typeof crawl.toObject === 'function' ? crawl.toObject() : crawl;
  return {
    enabled: true,
    nextPageSelector: c.nextPageSelector || null,
    linkSelector: c.linkSelector || null,
    sitemap: Boolean(c.sitemap),
    maxPages: c.maxPages || 100,
  };
}

/** Marks the start URLs as seen so discovered links back to them are not re-queued. */
async function seedCrawl(runId, urls) {
  const normalized = urls.map((u) => normalizeCrawlUrl(u)).filter(Boolean);
  if (normalized.length === 0) return;
  try {
    const { redis } = await import('../../config/redis.js');
    const key = crawlSeenKey(runId.toString());
    await redis.sadd(key, ...normalized);
    await redis.expire(key, CRAWL_SEEN_TTL_SECONDS);
  } catch (err) {
    // Without the seed a start page may be fetched twice; the run still works
    logger.warn({ err: err.message, runId }, 'Could not seed crawl de-duplication set');
  }
}

async function syncScheduleSafely(job) {
  try {
    await syncJobSchedule(job);
  } catch (err) {
    // The job is saved either way; surface the problem instead of failing silently
    logger.error({ err: err.message, jobId: job._id }, 'Failed to register job schedule');
    throw new ConflictError('The job was saved, but its schedule could not be registered. Try saving again.');
  }
}

/** Adds the computed next scheduled run time to a job for API responses. */
export function withNextRun(job) {
  const json = typeof job.toJSON === 'function' ? job.toJSON() : { ...job };
  json.nextRunAt = getNextRunAt(json.schedule, json.scheduleTimezone);
  return json;
}

/**
 * Cancel the active run of a job: marks it cancelled, removes pages still waiting
 * in the queue, and tells connected clients. A page a worker has already started
 * may still finish and save its result; any page picked up afterwards is skipped
 * (see processor.js).
 */
export async function cancelJobRun({ jobId, userId, queue = getScrapeQueue(), publish = publishRunCancelled }) {
  const job = await Job.findOne({ _id: jobId, userId });
  if (!job) {
    throw new NotFoundError('Job not found');
  }

  const now = new Date();
  const run = await JobRun.findOneAndUpdate(
    { jobId: job._id, userId, status: 'running' },
    { $set: { status: 'cancelled', finishedAt: now } },
    { returnDocument: 'after' }
  );
  if (!run) {
    throw new ConflictError('This job has no run in progress');
  }

  run.durationMs = run.startedAt ? now.getTime() - new Date(run.startedAt).getTime() : 0;
  await run.save();
  job.status = 'cancelled';
  await job.save();

  let removed = 0;
  try {
    const waiting = await queue.getJobs(['waiting', 'delayed', 'prioritized', 'paused']);
    for (const qJob of waiting) {
      if (qJob?.data?.runId === run._id.toString()) {
        await qJob.remove();
        removed++;
      }
    }
  } catch (err) {
    logger.warn({ err: err.message, runId: run._id }, 'Could not remove queued pages for cancelled run');
  }

  await publish({ userId: userId.toString(), job, run });
  if (job.webhookUrl) await queueWebhook({ jobId: job._id, runId: run._id });
  logger.info({ jobId: job._id, runId: run._id, removed }, 'Run cancelled');
  return { run, removed };
}

async function publishRunCancelled({ userId, job, run }) {
  try {
    const { redis } = await import('../../config/redis.js');
    await redis.publish(
      EVENTS_CHANNEL,
      JSON.stringify({
        type: REALTIME_EVENTS.RUN_FINISHED,
        userId,
        jobId: job._id.toString(),
        runId: run._id.toString(),
        status: 'cancelled',
        durationMs: run.durationMs || 0,
        scraped: run.pagesScraped || 0,
        failed: run.pagesFailed || 0,
        skipped: run.pagesSkipped || 0,
        total: run.totalUrls || 0,
        ts: Date.now(),
      })
    );
  } catch (err) {
    logger.warn({ err: err.message }, 'Failed to publish run cancellation (clients will resync by polling)');
  }
}
