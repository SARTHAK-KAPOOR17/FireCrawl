// Must be the first import: ES module imports are hoisted and evaluated in order,
// so a later `dotenv.config()` call would run after config modules had already
// read process.env (silently falling back to defaults).
import 'dotenv/config';

import mongoose from 'mongoose';
import { Worker } from 'bullmq';
import { QUEUE_NAME, PREVIEW_QUEUE_NAME, WEBHOOK_QUEUE_NAME, Result, dropLegacyResultIndex } from '@scraper/shared';
import { redisConnection, getRedisClient, closeRedisClient } from './config/redis.js';
import { connectDB } from './config/db.js';
import { processScrapeJob, fetchStrategyFor } from './processor.js';
import { runPreview } from './preview.js';
import { closeCrawler } from './crawler.js';
import { closeBrowser } from './services/browserFetcher.js';
import { deliverWebhook, closeWebhooks } from './webhooks.js';
import { getResultWriter } from './services/resultWriter.js';
import { closePublisherClient } from './services/eventPublisher.js';
import { getEventThrottle } from './services/eventThrottle.js';
import { setupWorkerProcessHandlers } from './exceptions/processHandlers.js';
import { logger } from './utils/logger.js';

const concurrency = parseInt(process.env.WORKER_CONCURRENCY || '5', 10);

let worker;
let previewWorker;
let webhookWorker;
const resultWriter = getResultWriter();

const startWorker = async () => {
  try {
    try {
      await connectDB();
      await dropLegacyResultIndex(Result);
    } catch (dbErr) {
      logger.warn('Worker starting without immediate MongoDB connection (is Docker running?)');
    }

    const redis = getRedisClient();

    worker = new Worker(
      QUEUE_NAME,
      async (job) => {
        return await processScrapeJob(job, { redis, resultWriter });
      },
      {
        connection: redisConnection,
        concurrency,
      }
    );

    // Selector previews: fetch + extract one page, store nothing, return the result
    previewWorker = new Worker(
      PREVIEW_QUEUE_NAME,
      async (job) => runPreview({ ...job.data, fetchOptions: fetchStrategyFor(job.data) }, { redis }),
      { connection: redisConnection, concurrency: 2 }
    );
    previewWorker.on('error', (err) => logger.error({ err: err.message }, 'Preview worker error'));

    // Signed "run finished" notifications, retried with backoff
    webhookWorker = new Worker(WEBHOOK_QUEUE_NAME, (job) => deliverWebhook(job), {
      connection: redisConnection,
      concurrency: 5,
    });
    webhookWorker.on('error', (err) => logger.error({ err: err.message }, 'Webhook worker error'));

    setupWorkerProcessHandlers({ worker, mongoose, redis, resultWriter, closePublisher: closePublisherClient });

    worker.on('ready', () => {
      logger.info({ queue: QUEUE_NAME, concurrency }, 'worker ready');
    });

    worker.on('error', (err) => {
      logger.error({ err: err.message }, 'BullMQ worker error');
    });

    worker.on('failed', (job, err) => {
      logger.error(
        {
          jobId: job?.data?.jobId,
          runId: job?.data?.runId,
          url: job?.data?.url,
          err: err.message,
        },
        'Job attempt failed'
      );
    });

    logger.info({ queue: QUEUE_NAME, concurrency }, 'worker ready');

    const shutdown = async (signal) => {
      logger.info(`${signal} received: closing BullMQ worker`);
      try {
        await getEventThrottle().flushAll();
      } catch (_) {}
      try {
        await closePublisherClient();
      } catch (_) {}
      try {
        if (resultWriter && typeof resultWriter.shutdown === 'function') {
          await resultWriter.shutdown();
        }
      } catch (_) {}
      if (worker) {
        await worker.close();
      }
      if (previewWorker) {
        await previewWorker.close();
      }
      await closeCrawler().catch(() => {});
      await closeBrowser();
      if (webhookWorker) await webhookWorker.close();
      await closeWebhooks().catch(() => {});
      try {
        await closeRedisClient();
      } catch (_) {}
      try {
        await mongoose.disconnect();
      } catch (_) {}
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error({ err: error.message }, 'Failed to start worker');
    process.exit(1);
  }
};

startWorker();
