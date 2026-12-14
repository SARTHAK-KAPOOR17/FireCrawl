import { Job, JobRun } from '@scraper/shared';
import { logger } from '../utils/logger.js';
import { getEventThrottle } from './eventThrottle.js';
import { enqueueRunWebhook } from '../webhooks.js';

/**
 * Atomically records terminal URL outcome and finalizes run if all URLs are completed.
 * Race-safe via conditional update on status: 'running'.
 */
export async function recordOutcomeAndFinalizeRun({
  jobId,
  runId,
  url,
  outcome,
  skipReason = null,
  cacheHit = false,
  error = null,
  userId = null,
  models = { Job, JobRun },
  throttle = getEventThrottle(),
  notifyWebhook = models.Job === Job ? enqueueRunWebhook : null,
}) {
  const { Job: JobModel, JobRun: JobRunModel } = models;

  const incOps = {};

  if (outcome === 'scraped') {
    incOps.pagesScraped = 1;
  } else if (outcome === 'skipped') {
    incOps.pagesSkipped = 1;
    if (skipReason === 'duplicate') {
      incOps.duplicatesSkipped = 1;
    } else if (skipReason === 'navigation') {
      incOps.navigationPages = 1;
    } else if (skipReason === 'robots' || error?.code === 'ROBOTS_DISALLOWED') {
      incOps.robotsBlocked = 1;
    }
  } else {
    incOps.pagesFailed = 1;
  }

  if (cacheHit) {
    incOps.cacheHits = 1;
  }

  const updateOps = {
    $inc: incOps,
  };

  if (outcome === 'failed' && error) {
    const code = error.code || 'UNKNOWN_ERROR';
    updateOps.$inc[`failureReasons.${code}`] = 1;

    if (url) {
      updateOps.$push = {
        failedUrls: {
          $each: [
            {
              url,
              code,
              message: error.message || 'Scrape failed',
            },
          ],
          $slice: -50,
        },
      };
    }
  }

  const updatedRun = await JobRunModel.findByIdAndUpdate(runId, updateOps, { returnDocument: 'after' });

  if (!updatedRun) {
    logger.warn({ runId }, 'JobRun not found when recording outcome');
    return null;
  }

  const pagesScraped = updatedRun.pagesScraped || 0;
  const pagesFailed = updatedRun.pagesFailed || 0;
  const pagesSkipped = updatedRun.pagesSkipped || 0;
  const totalProcessed = pagesScraped + pagesFailed + pagesSkipped;
  const resolvedUserId = (userId || updatedRun.userId)?.toString();

  if (throttle && resolvedUserId) {
    throttle.recordPageDone({
      userId: resolvedUserId,
      jobId: jobId.toString(),
      runId: runId.toString(),
      page: {
        url,
        outcome,
        code: error?.code,
        cached: Boolean(cacheHit),
      },
      progress: {
        scraped: pagesScraped,
        failed: pagesFailed,
        skipped: pagesSkipped,
        total: updatedRun.totalUrls,
        cacheHits: updatedRun.cacheHits || 0,
      },
    });
  }

  if (totalProcessed >= updatedRun.totalUrls) {
    const now = new Date();
    const durationMs = updatedRun.startedAt
      ? now.getTime() - new Date(updatedRun.startedAt).getTime()
      : 0;

    // Skipped pages (duplicate content, robots.txt) are handled outcomes, not errors:
    // a re-run where nothing changed is still a completed run.
    const finalStatus = pagesScraped + pagesSkipped > 0 ? 'completed' : 'failed';

    // Race-safe: conditional update ensures only one concurrent worker executes finalization
    const finalizedRun = await JobRunModel.findOneAndUpdate(
      { _id: runId, status: 'running' },
      {
        $set: {
          status: finalStatus,
          finishedAt: now,
          durationMs,
        },
      },
      { returnDocument: 'after' }
    );

    if (finalizedRun) {
      if (throttle && resolvedUserId) {
        await throttle.flushAndFinish({
          userId: resolvedUserId,
          jobId: jobId.toString(),
          runId: runId.toString(),
          status: finalStatus,
          durationMs,
          scraped: finalizedRun.pagesScraped,
          failed: finalizedRun.pagesFailed,
          skipped: finalizedRun.pagesSkipped,
          total: finalizedRun.totalUrls,
          cacheHits: finalizedRun.cacheHits || 0,
        });
      }

      logger.info(
        {
          jobId,
          runId,
          status: finalStatus,
          durationMs,
          pagesScraped,
          pagesFailed,
          pagesSkipped,
        },
        'Run finalized successfully'
      );

      await JobModel.findByIdAndUpdate(jobId, { status: finalStatus });
      if (notifyWebhook) await notifyWebhook({ jobId, runId });
      return finalizedRun;
    }
  }

  return updatedRun;
}

/**
 * Atomically increments cacheHits counter for a JobRun
 */
export async function recordCacheHit({ runId, models = { JobRun } }) {
  const { JobRun: JobRunModel } = models;
  return await JobRunModel.findByIdAndUpdate(
    runId,
    { $inc: { cacheHits: 1 } },
    { returnDocument: 'after' }
  );
}

