import crypto from 'crypto';

export const WEBHOOK_QUEUE_NAME = 'webhooks';
export const WEBHOOK_SIGNATURE_HEADER = 'X-FireCrawl-Signature';
export const WEBHOOK_EVENT_HEADER = 'X-FireCrawl-Event';
// Receivers should reject deliveries older than this (replay protection)
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export const newWebhookSecret = () => 'whsec_' + crypto.randomBytes(24).toString('base64url');

/** Header value "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}`>". */
export function signWebhook(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

/** Reference check for receivers (also used in tests). */
export function verifyWebhookSignature(secret, body, header, { now = Date.now(), toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS } = {}) {
  const parts = Object.fromEntries(
    String(header || '')
      .split(',')
      .map((kv) => kv.split('=').map((s) => s.trim()))
      .filter((kv) => kv.length === 2)
  );
  const t = parseInt(parts.t, 10);
  if (!t || !parts.v1) return false;
  if (Math.abs(now / 1000 - t) > toleranceSeconds) return false;
  const expected = signWebhook(secret, body, t).split('v1=')[1];
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(parts.v1, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The JSON body sent when a run ends. */
export function buildRunFinishedPayload(job, run) {
  return {
    event: 'run.finished',
    jobId: job._id.toString(),
    jobName: job.name,
    runId: run._id.toString(),
    status: run.status,
    startedAt: run.startedAt || null,
    finishedAt: run.finishedAt || null,
    durationMs: run.durationMs ?? null,
    pages: {
      total: run.totalUrls ?? 0,
      scraped: run.pagesScraped ?? 0,
      skipped: run.pagesSkipped ?? 0,
      failed: run.pagesFailed ?? 0,
    },
    // API paths to fetch the data (authenticate with an API key)
    links: {
      results: `/jobs/${job._id}/results`,
      export: `/jobs/${job._id}/results/export?format=json`,
      compare: `/jobs/${job._id}/runs/${run._id}/changes`,
    },
  };
}
