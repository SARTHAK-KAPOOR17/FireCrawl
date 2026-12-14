import { Queue, Worker } from 'bullmq';
import cronParser from 'cron-parser';
import { SCHEDULE_QUEUE_NAME, ConflictError, NotFoundError } from '@scraper/shared';
import { getRedisConfig } from '../../config/redis.js';
import { logger } from '../../utils/logger.js';

// Runs closer together than this would hammer target sites
export const MIN_SCHEDULE_INTERVAL_MINUTES = parseInt(process.env.MIN_SCHEDULE_INTERVAL_MINUTES || '15', 10);

let scheduleQueue = null;
let scheduleWorker = null;

function connection() {
  const { lazyConnect, maxRetriesPerRequest, ...conn } = getRedisConfig();
  return conn;
}

export function getScheduleQueue() {
  if (!scheduleQueue) scheduleQueue = new Queue(SCHEDULE_QUEUE_NAME, { connection: connection() });
  return scheduleQueue;
}

const schedulerId = (jobId) => `job:${jobId}`;

/**
 * Checks a 5-field cron expression and timezone. Returns an error message, or
 * null when valid.
 */
export function getScheduleError(cron, timezone = 'UTC') {
  if (typeof cron !== 'string' || cron.trim().split(/\s+/).length !== 5) {
    return 'Use a 5-part cron expression, e.g. "0 9 * * 1" for Mondays at 09:00';
  }
  // cron-parser reports some problems (e.g. an unknown timezone) only when
  // computing dates, so parsing and stepping share one try
  try {
    const it = cronParser.parseExpression(cron.trim(), { tz: timezone || 'UTC' });
    // Check the smallest gap across the next few runs
    let prev = it.next().getTime();
    for (let i = 0; i < 5; i++) {
      const next = it.next().getTime();
      if ((next - prev) / 60000 < MIN_SCHEDULE_INTERVAL_MINUTES) {
        return `Runs must be at least ${MIN_SCHEDULE_INTERVAL_MINUTES} minutes apart`;
      }
      prev = next;
    }
  } catch (err) {
    return `Invalid schedule: ${err.message}`;
  }
  return null;
}

/** Next time a schedule fires, or null. */
export function getNextRunAt(cron, timezone = 'UTC') {
  if (!cron) return null;
  try {
    return cronParser.parseExpression(cron, { tz: timezone || 'UTC' }).next().toDate();
  } catch {
    return null;
  }
}

/**
 * Makes the queue's scheduler match the job: creates/updates it when the job
 * has a schedule, removes it otherwise. Safe to call repeatedly.
 */
export async function syncJobSchedule(job, queue = getScheduleQueue()) {
  const id = schedulerId(job._id.toString());
  if (job.schedule) {
    await queue.upsertJobScheduler(
      id,
      { pattern: job.schedule, tz: job.scheduleTimezone || 'UTC' },
      {
        name: 'scheduled-run',
        data: { jobId: job._id.toString(), userId: job.userId.toString() },
        opts: { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } },
      }
    );
  } else {
    await queue.removeJobScheduler(id);
  }
}

export async function removeJobSchedule(jobId, queue = getScheduleQueue()) {
  try {
    await queue.removeJobScheduler(schedulerId(jobId.toString()));
  } catch (err) {
    logger.warn({ err: err.message, jobId }, 'Failed to remove job schedule');
  }
}

/**
 * Handles one scheduled tick: starts a normal run. A run that is still going is
 * left alone (this tick is skipped); a deleted job removes its own schedule.
 */
export async function handleScheduledRun({ jobId, userId }, { startRun, removeSchedule = removeJobSchedule }) {
  try {
    await startRun({ jobId, userId, forceRefresh: true });
    logger.info({ jobId }, 'Scheduled run started');
    return 'started';
  } catch (err) {
    if (err instanceof ConflictError) {
      logger.info({ jobId }, 'Scheduled run skipped: previous run still in progress');
      return 'skipped';
    }
    if (err instanceof NotFoundError) {
      await removeSchedule(jobId);
      return 'removed';
    }
    throw err;
  }
}

/** Starts the worker that turns schedule ticks into runs (one per server process). */
export function startScheduleWorker({ startRun }) {
  if (scheduleWorker) return scheduleWorker;
  scheduleWorker = new Worker(SCHEDULE_QUEUE_NAME, async (qJob) => handleScheduledRun(qJob.data, { startRun }), {
    connection: connection(),
    concurrency: 2,
  });
  scheduleWorker.on('error', (err) => logger.error({ err: err.message }, 'Schedule worker error'));
  logger.info('Schedule worker started');
  return scheduleWorker;
}

export async function closeScheduler() {
  await Promise.allSettled([scheduleWorker?.close(), scheduleQueue?.close()]);
  scheduleWorker = null;
  scheduleQueue = null;
}
