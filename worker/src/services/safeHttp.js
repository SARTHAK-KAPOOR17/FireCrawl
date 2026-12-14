import dns from 'dns';
import http from 'http';
import https from 'https';
import axios from 'axios';
import {
  InvalidUrlError,
  SsrfBlockedError,
  getUnsafeUrlReason,
  isBlockedIp,
  isBlockedHostLiteral,
  isPrivateNetworkScrapingAllowed,
} from '@scraper/shared';

const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * DNS lookup that rejects any hostname resolving to a non-public address.
 * Running the check inside the socket's lookup (rather than resolving once up front)
 * closes the DNS-rebinding gap: the address that is checked is the address connected to.
 * It also applies to every redirect hop, since redirects reuse these agents.
 */
function guardedLookup(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);

    if (!isPrivateNetworkScrapingAllowed()) {
      const blocked = addresses.find((a) => isBlockedIp(a.address));
      if (blocked) {
        return callback(
          new SsrfBlockedError(`Refusing to connect: ${hostname} resolves to a non-public address`, {
            hostname,
          })
        );
      }
    }

    if (options.all) return callback(null, addresses);
    const first = addresses[0];
    return callback(null, first.address, first.family);
  });
}

const httpAgent = new http.Agent({ keepAlive: true, lookup: guardedLookup });
const httpsAgent = new https.Agent({ keepAlive: true, lookup: guardedLookup });

/**
 * Node skips the lookup function for literal IP hosts, so redirect targets are also
 * checked here before they are followed.
 */
function beforeRedirect(options) {
  if (!isPrivateNetworkScrapingAllowed() && isBlockedHostLiteral(options.hostname)) {
    throw new SsrfBlockedError('Redirect to a private, loopback, or internal address was blocked', {
      hostname: options.hostname,
    });
  }
}

const maxResponseBytes = () =>
  parseInt(process.env.MAX_RESPONSE_BYTES || String(DEFAULT_MAX_RESPONSE_BYTES), 10);

const client = axios.create({
  httpAgent,
  httpsAgent,
  // Never route through env-configured proxies: the address check must apply to the real target
  proxy: false,
  maxRedirects: 5,
  beforeRedirect,
});

/**
 * SSRF-safe GET for user-supplied URLs. Throws SsrfBlockedError for internal destinations
 * and InvalidUrlError for malformed/unsupported URLs (both non-retryable); other errors
 * are passed through unchanged.
 * @param {string} url
 * @param {import('axios').AxiosRequestConfig} [config]
 */
export async function safeGet(url, config = {}) {
  const { viaProxy, ...axiosConfig } = config;
  if (viaProxy) return proxiedGet(url, axiosConfig, viaProxy);
  config = axiosConfig;
  const reason = getUnsafeUrlReason(url);
  if (reason) {
    const host = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return null;
      }
    })();
    if (host && isBlockedHostLiteral(host)) throw new SsrfBlockedError(reason, { url });
    throw new InvalidUrlError(reason, { url });
  }

  try {
    return await client.get(url, {
      maxContentLength: maxResponseBytes(),
      maxBodyLength: maxResponseBytes(),
      ...config,
    });
  } catch (err) {
    // axios (and follow-redirects, for redirect hops) wrap errors raised by the lookup /
    // redirect hooks; surface the typed error so it is classified as non-retryable
    // instead of a generic, retryable network failure.
    let cause = err?.cause;
    for (let depth = 0; cause && depth < 5; depth++) {
      if (cause instanceof SsrfBlockedError || cause instanceof InvalidUrlError) throw cause;
      cause = cause.cause;
    }
    throw err;
  }
}

/**
 * Throws unless the URL is a public http(s) address. Resolves the hostname, so
 * it can run before a request whose DNS is resolved elsewhere (by a proxy).
 */
export async function assertPublicTarget(url, { lookup = dns.promises.lookup } = {}) {
  const reason = getUnsafeUrlReason(url);
  let host = null;
  try {
    host = new URL(url).hostname;
  } catch (_) {}
  if (reason) {
    if (host && isBlockedHostLiteral(host)) throw new SsrfBlockedError(reason, { url });
    throw new InvalidUrlError(reason, { url });
  }
  if (isPrivateNetworkScrapingAllowed()) return;
  const addresses = await lookup(host, { all: true });
  if (addresses.some((a) => isBlockedIp(a.address))) {
    throw new SsrfBlockedError(`Refusing to connect: ${host} resolves to a non-public address`, { hostname: host });
  }
}

const MAX_PROXY_REDIRECTS = 5;

/**
 * GET through an outbound proxy. The proxy resolves hostnames itself, so the
 * socket-level address check cannot apply; instead every hop (including each
 * redirect, followed manually) is resolved and checked first. Remaining gap,
 * documented in the README: DNS answers that change between our check and the
 * proxy's lookup (DNS rebinding).
 */
async function proxiedGet(url, config, proxy, { lookup } = {}) {
  const [{ HttpsProxyAgent }, { HttpProxyAgent }] = await Promise.all([
    import('https-proxy-agent'),
    import('http-proxy-agent'),
  ]);
  const agents = { httpAgent: new HttpProxyAgent(proxy.href), httpsAgent: new HttpsProxyAgent(proxy.href) };
  let current = url;
  for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
    await assertPublicTarget(current, lookup ? { lookup } : undefined);
    const response = await axios.get(current, {
      maxContentLength: maxResponseBytes(),
      maxBodyLength: maxResponseBytes(),
      ...config,
      ...agents,
      proxy: false,
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
    });
    const location = response.headers?.location;
    if (response.status >= 300 && location) {
      current = new URL(location, current).href;
      continue;
    }
    response.finalUrl = current;
    return response;
  }
  throw new InvalidUrlError(`More than ${MAX_PROXY_REDIRECTS} redirects`, { url });
}

/**
 * SSRF-safe POST (used for webhooks). Same address checks as safeGet; callers
 * should pass maxRedirects: 0 so a redirect cannot turn into a different request.
 */
export async function safePost(url, body, config = {}) {
  const reason = getUnsafeUrlReason(url);
  if (reason) {
    let host = null;
    try {
      host = new URL(url).hostname;
    } catch (_) {}
    if (host && isBlockedHostLiteral(host)) throw new SsrfBlockedError(reason, { url });
    throw new InvalidUrlError(reason, { url });
  }
  try {
    return await client.post(url, body, {
      maxContentLength: 64 * 1024,
      maxBodyLength: 1024 * 1024,
      ...config,
    });
  } catch (err) {
    let cause = err?.cause;
    for (let depth = 0; cause && depth < 5; depth++) {
      if (cause instanceof SsrfBlockedError || cause instanceof InvalidUrlError) throw cause;
      cause = cause.cause;
    }
    throw err;
  }
}

export const safeHttpClient = { get: safeGet, post: safePost };
