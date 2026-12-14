import { Queue, QueueEvents } from 'bullmq';
import { PREVIEW_QUEUE_NAME, AppError, RateLimitError } from '@scraper/shared';
import { getRedisConfig, redis as defaultRedis } from '../../config/redis.js';

const PREVIEW_TIMEOUT_MS = parseInt(process.env.PREVIEW_TIMEOUT_MS || '30000', 10);
const PREVIEWS_PER_MINUTE = parseInt(process.env.PREVIEWS_PER_MINUTE || '30', 10);

let previewQueue = null;
let previewEvents = null;

function getPreviewQueue() {
  if (!previewQueue) {
    const { lazyConnect, maxRetriesPerRequest, ...connection } = getRedisConfig();
    previewQueue = new Queue(PREVIEW_QUEUE_NAME, { connection });
    previewEvents = new QueueEvents(PREVIEW_QUEUE_NAME, { connection });
  }
  return { queue: previewQueue, events: previewEvents };
}

/** Fixed-window limit so one user cannot use previews to hammer sites. */
async function enforcePreviewLimit(redis, userId) {
  const key = `preview:limit:${userId}:${Math.floor(Date.now() / 60000)}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 60);
  if (count > PREVIEWS_PER_MINUTE) {
    throw new RateLimitError(`Preview limit reached (${PREVIEWS_PER_MINUTE} per minute). Try again shortly.`);
  }
}

/**
 * Asks a worker to fetch one page and apply the selectors, then waits for the
 * answer. Nothing is stored.
 */
export async function previewSelectors(
  { userId, data },
  { redis = defaultRedis, queueBundle = null, timeoutMs = PREVIEW_TIMEOUT_MS } = {}
) {
  await enforcePreviewLimit(redis, userId.toString());

  const { queue, events } = queueBundle || getPreviewQueue();
  const job = await queue.add(
    'preview',
    {
      url: data.url,
      selectors: data.selectors,
      itemSelector: data.itemSelector || null,
      fieldTypes: data.fieldTypes || null,
      mode: data.mode || 'static',
      waitForSelector: data.waitForSelector || null,
      useProxy: Boolean(data.useProxy),
    },
    { attempts: 1, removeOnComplete: { age: 300 }, removeOnFail: { age: 300 } }
  );

  try {
    return await job.waitUntilFinished(events, timeoutMs);
  } catch (err) {
    if (/timed out/i.test(err.message || '')) {
      throw new AppError('The preview took too long. The site may be slow, or no worker is running.', {
        code: 'PREVIEW_TIMEOUT',
        statusCode: 504,
      });
    }
    throw err;
  }
}
