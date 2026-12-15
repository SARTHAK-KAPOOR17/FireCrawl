import crypto from 'crypto';
import { RateLimitError } from '@scraper/shared';
import { logger } from '../utils/logger.js';

// How long a request may wait on Redis before the limiter steps aside
const REDIS_WAIT_MS = 1000;
// One warning per limiter per minute while Redis is down, not one per request
const WARN_EVERY_MS = 60_000;

// ioredis queues commands and retries while it reconnects, which can hold a
// request for many seconds; resolve to null instead of waiting that long.
function withinTime(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Fixed-window rate limiter stored in Redis, so limits hold across every API
 * instance. If Redis is down, slow or failing, the request is allowed at once
 * (and logged): an outage of the limiter should not take sign-in down with it.
 *
 * rateLimit({ name, limit, windowSeconds, key: (req) => string })
 */
export function rateLimit({ name, limit, windowSeconds, key = (req) => req.ip, redis: injected = null }) {
  let redisPromise = injected ? Promise.resolve(injected) : null;
  let lastWarning = 0;
  const allowWithoutLimit = (next, reason) => {
    if (Date.now() - lastWarning > WARN_EVERY_MS) {
      lastWarning = Date.now();
      logger.warn({ reason, limiter: name }, 'Rate limiter unavailable; allowing requests');
    }
    return next();
  };
  const getRedis = () => {
    if (!redisPromise) redisPromise = import('../config/redis.js').then((m) => m.redis);
    return redisPromise;
  };

  return async (req, res, next) => {
    const max = typeof limit === 'function' ? limit() : limit;
    if (!max || max <= 0) return next();
    // Route tests run without Redis; the limiter's own tests inject a store
    if (!injected && process.env.NODE_ENV === 'test') return next();
    const window = Math.floor(Date.now() / 1000 / windowSeconds);
    const id = crypto.createHash('sha256').update(String(key(req) || 'unknown')).digest('hex').slice(0, 32);
    const redisKey = `rl:${name}:${id}:${window}`;

    let count;
    try {
      const redis = await getRedis();
      // A real client reports its connection state; skip straight away when it isn't ready
      if (redis.status !== undefined && redis.status !== 'ready') {
        return allowWithoutLimit(next, `Redis ${redis.status}`);
      }
      count = await withinTime(redis.incr(redisKey), REDIS_WAIT_MS);
      if (count === null) return allowWithoutLimit(next, 'Redis did not answer in time');
      if (count === 1) redis.expire(redisKey, windowSeconds + 1).catch(() => {});
    } catch (err) {
      return allowWithoutLimit(next, err.message);
    }

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - count)));
    if (count > max) {
      const retryAfter = (window + 1) * windowSeconds - Math.floor(Date.now() / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      return next(new RateLimitError('Too many requests. Please wait a moment and try again.'));
    }
    return next();
  };
}

const envInt = (name, fallback) => () => parseInt(process.env[name] ?? String(fallback), 10);
const emailKey = (req) => `${req.ip}|${String(req.body?.email || '').toLowerCase().trim()}`;

// Sign-in: per IP and email (slows password guessing on one account), plus per IP overall
export const loginLimiter = [
  rateLimit({ name: 'login-account', limit: envInt('LOGIN_ATTEMPTS_PER_15_MIN', 10), windowSeconds: 900, key: emailKey }),
  rateLimit({ name: 'login-ip', limit: envInt('LOGIN_ATTEMPTS_PER_IP_15_MIN', 50), windowSeconds: 900 }),
];
// Sign-up, password reset and email links: per IP
export const accountActionLimiter = rateLimit({
  name: 'account-actions',
  limit: envInt('ACCOUNT_ACTIONS_PER_IP_15_MIN', 20),
  windowSeconds: 900,
});
// Everything else: a generous per-IP ceiling (0 turns it off)
export const apiLimiter = rateLimit({ name: 'api', limit: envInt('API_REQUESTS_PER_IP_PER_MINUTE', 600), windowSeconds: 60 });
