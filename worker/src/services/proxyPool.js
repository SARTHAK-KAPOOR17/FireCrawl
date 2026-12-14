import { logger } from '../utils/logger.js';

/**
 * Outbound proxies and user-agent rotation, configured on the worker:
 *   PROXY_URLS=http://user:pass@proxy1:8080,http://proxy2:3128
 *   PROXY_ROTATION=round-robin | random      (default round-robin)
 *   PROXY_COOLDOWN_MS=60000                  (skip a proxy this long after it fails)
 *   ROTATE_USER_AGENT=true                   (pick a browser user agent per request)
 *   USER_AGENTS=ua1|ua2                      (optional custom list, "|"-separated)
 */

export const DEFAULT_USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

/** Parses PROXY_URLS. Invalid entries are logged (without credentials) and skipped. */
export function parseProxyList(raw) {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      try {
        const u = new URL(entry);
        if (!['http:', 'https:'].includes(u.protocol)) throw new TypeError('unsupported protocol');
        return {
          href: u.href,
          server: `${u.protocol}//${u.host}`,
          username: decodeURIComponent(u.username) || null,
          password: decodeURIComponent(u.password) || null,
          // Safe to log: never includes credentials
          label: u.host,
        };
      } catch (err) {
        logger.warn({ entry: entry.replace(/\/\/[^@/]*@/, '//***@') }, `Ignoring invalid proxy URL (${err.message})`);
        return null;
      }
    })
    .filter(Boolean);
}

export class ProxyPool {
  constructor(proxies, { rotation = 'round-robin', cooldownMs = 60000, now = () => Date.now(), random = Math.random } = {}) {
    this.proxies = proxies;
    this.rotation = rotation;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.random = random;
    this.index = 0;
    this.badUntil = new Map();
  }

  get size() {
    return this.proxies.length;
  }

  /** Next usable proxy; if all are cooling down, the one that recovers first. */
  next() {
    if (this.proxies.length === 0) return null;
    const t = this.now();
    const healthy = this.proxies.filter((p) => (this.badUntil.get(p.href) || 0) <= t);
    const candidates = healthy.length ? healthy : [...this.proxies].sort((a, b) => this.badUntil.get(a.href) - this.badUntil.get(b.href)).slice(0, 1);
    if (this.rotation === 'random') return candidates[Math.floor(this.random() * candidates.length)];
    const p = candidates[this.index % candidates.length];
    this.index++;
    return p;
  }

  markBad(proxy) {
    if (!proxy) return;
    this.badUntil.set(proxy.href, this.now() + this.cooldownMs);
    logger.warn({ proxy: proxy.label, cooldownMs: this.cooldownMs }, 'Proxy failed; cooling down');
  }
}

let pool = null;
export function getProxyPool(env = process.env) {
  if (!pool) {
    pool = new ProxyPool(parseProxyList(env.PROXY_URLS), {
      rotation: env.PROXY_ROTATION === 'random' ? 'random' : 'round-robin',
      cooldownMs: parseInt(env.PROXY_COOLDOWN_MS || '60000', 10),
    });
    if (pool.size) logger.info({ proxies: pool.proxies.map((p) => p.label) }, 'Proxy pool configured');
  }
  return pool;
}

export function pickUserAgent(env = process.env, random = Math.random) {
  if (env.ROTATE_USER_AGENT !== 'true') return null;
  const list = env.USER_AGENTS ? env.USER_AGENTS.split('|').map((s) => s.trim()).filter(Boolean) : DEFAULT_USER_AGENTS;
  return list.length ? list[Math.floor(random() * list.length)] : null;
}
