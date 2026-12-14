import { Queue, UnrecoverableError } from 'bullmq';
import {
  SsrfBlockedError,
  InvalidUrlError,
  HttpStatusError,
  Job,
  JobRun,
  WEBHOOK_QUEUE_NAME,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_EVENT_HEADER,
  signWebhook,
  buildRunFinishedPayload,
} from '@scraper/shared';
import { safePost } from './services/safeHttp.js';
import { redisConnection } from './config/redis.js';
import { logger } from './utils/logger.js';

export const WEBHOOK_ATTEMPTS = 5;

let webhookQueue = null;
function getWebhookQueue() {
  if (!webhookQueue) webhookQueue = new Queue(WEBHOOK_QUEUE_NAME, { connection: redisConnection });
  return webhookQueue;
}

export const webhookJobOptions = {
  attempts: WEBHOOK_ATTEMPTS,
  backoff: { type: 'exponential', delay: 10000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 500 },
};

/** Queues the "run finished" webhook if the job has one. Never throws. */
export async function enqueueRunWebhook({ jobId, runId }, { models = { Job }, queue = null } = {}) {
  try {
    const job = await models.Job.findById(jobId).select('webhookUrl');
    if (!job?.webhookUrl) return false;
    await (queue || getWebhookQueue()).add('run.finished', { jobId: jobId.toString(), runId: runId.toString() }, webhookJobOptions);
    return true;
  } catch (err) {
    logger.warn({ err: err.message, jobId, runId }, 'Could not queue webhook');
    return false;
  }
}

/**
 * Sends one webhook delivery. Throws on failure so BullMQ retries with backoff;
 * the outcome of every attempt is recorded on the run.
 */
export async function deliverWebhook(qJob, { models = { Job, JobRun }, post = safePost, now = () => Date.now() } = {}) {
  const { jobId, runId, test = false } = qJob.data;
  const job = await models.Job.findById(jobId).select('+webhookSecret');
  if (!job?.webhookUrl || !job.webhookSecret) return { skipped: 'no-webhook' };

  let payload;
  if (test) {
    payload = { event: 'webhook.test', jobId: job._id.toString(), jobName: job.name, sentAt: new Date(now()).toISOString() };
  } else {
    const run = await models.JobRun.findById(runId);
    if (!run) return { skipped: 'no-run' };
    payload = buildRunFinishedPayload(job, run);
  }

  const body = JSON.stringify(payload);
  const attempt = (qJob.attemptsMade || 0) + 1;
  const record = (fields) =>
    test || !runId
      ? Promise.resolve()
      : models.JobRun.findByIdAndUpdate(runId, { $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`webhook.${k}`, v])) });

  try {
    const response = await post(job.webhookUrl, body, {
      timeout: 10000,
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'FireCrawl-Webhooks/1.0',
        [WEBHOOK_EVENT_HEADER]: payload.event,
        [WEBHOOK_SIGNATURE_HEADER]: signWebhook(job.webhookSecret, body, Math.floor(now() / 1000)),
      },
      // Any HTTP status is an answer; only 2xx counts as delivered
      validateStatus: () => true,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new HttpStatusError(response.status, `Endpoint answered HTTP ${response.status}`);
    }
    await record({ status: 'delivered', attempts: attempt, responseStatus: response.status, deliveredAt: new Date(), lastError: null });
    logger.info({ jobId, runId, test, status: response.status }, 'Webhook delivered');
    return { delivered: true, status: response.status };
  } catch (err) {
    const final = attempt >= (qJob.opts?.attempts || WEBHOOK_ATTEMPTS);
    await record({ status: final ? 'failed' : 'retrying', attempts: attempt, lastError: String(err.message).slice(0, 300) });
    logger.warn({ jobId, runId, attempt, err: err.message }, 'Webhook delivery failed');
    // A blocked or malformed address will never succeed: stop retrying
    if (err instanceof SsrfBlockedError || err instanceof InvalidUrlError) {
      await record({ status: 'failed' });
      throw new UnrecoverableError(err.message);
    }
    throw err;
  }
}

export async function closeWebhooks() {
  if (webhookQueue) await webhookQueue.close();
  webhookQueue = null;
}
