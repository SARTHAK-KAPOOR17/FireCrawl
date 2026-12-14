import { describe, it, expect, jest, afterAll, beforeAll } from '@jest/globals';
import http from 'http';
import { parseProxyList, ProxyPool, pickUserAgent, DEFAULT_USER_AGENTS } from '../../worker/src/services/proxyPool.js';
import { safeGet, assertPublicTarget } from '../../worker/src/services/safeHttp.js';
import { fetchHtml, isProxyFailure } from '../../worker/src/services/pageFetcher.js';
import { fetchStrategyFor } from '../../worker/src/processor.js';

describe('Proxy list and rotation', () => {
  it('parses proxies and keeps credentials out of labels', () => {
    const list = parseProxyList('http://user:p%40ss@proxy1.example:8080, https://proxy2.example:3128 ,ftp://bad, nonsense');
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ server: 'http://proxy1.example:8080', username: 'user', password: 'p@ss', label: 'proxy1.example:8080' });
    expect(list[1].username).toBeNull();
  });

  it('rotates round-robin and skips proxies cooling down', () => {
    let t = 0;
    const pool = new ProxyPool(parseProxyList('http://a.example:1,http://b.example:1,http://c.example:1'), { now: () => t, cooldownMs: 1000 });
    expect([pool.next(), pool.next(), pool.next(), pool.next()].map((p) => p.label)).toEqual([
      'a.example:1',
      'b.example:1',
      'c.example:1',
      'a.example:1',
    ]);
    pool.markBad(pool.proxies[1]);
    const seen = new Set(Array.from({ length: 6 }, () => pool.next().label));
    expect(seen.has('b.example:1')).toBe(false);
    t = 2000;
    expect(new Set(Array.from({ length: 6 }, () => pool.next().label)).has('b.example:1')).toBe(true);
  });

  it('falls back to the proxy that recovers first when all are down', () => {
    let t = 0;
    const pool = new ProxyPool(parseProxyList('http://a.example:1,http://b.example:1'), { now: () => t, cooldownMs: 1000 });
    pool.markBad(pool.proxies[0]);
    t = 10;
    pool.markBad(pool.proxies[1]);
    expect(pool.next().label).toBe('a.example:1');
  });

  it('rotates user agents only when enabled', () => {
    expect(pickUserAgent({})).toBeNull();
    expect(DEFAULT_USER_AGENTS).toContain(pickUserAgent({ ROTATE_USER_AGENT: 'true' }));
    expect(pickUserAgent({ ROTATE_USER_AGENT: 'true', USER_AGENTS: 'A|B' }, () => 0.99)).toBe('B');
  });
});

describe('Proxy safety', () => {
  it('checks the target itself before a proxied request', async () => {
    await expect(assertPublicTarget('http://10.0.0.8/')).rejects.toMatchObject({ name: 'SsrfBlockedError' });
    await expect(
      assertPublicTarget('https://looks-public.example/', { lookup: async () => [{ address: '192.168.1.4', family: 4 }] })
    ).rejects.toMatchObject({ name: 'SsrfBlockedError' });
    await expect(
      assertPublicTarget('https://public.example/', { lookup: async () => [{ address: '93.184.216.34', family: 4 }] })
    ).resolves.toBeUndefined();
  });

  it('never fetches directly when a job asked for a proxy and none exist', async () => {
    const fetcher = jest.fn();
    await expect(
      fetchHtml({
        url: 'https://example.com/',
        redis: null,
        checkRobotsFn: async () => {},
        rateLimiterFn: async () => {},
        fetcher,
        proxyPool: new ProxyPool([]),
      })
    ).rejects.toMatchObject({ code: 'PROXY_NOT_CONFIGURED' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cools down a proxy whose connection fails', async () => {
    const pool = new ProxyPool(parseProxyList('http://a.example:1'));
    const markBad = jest.spyOn(pool, 'markBad');
    const fetcher = jest.fn(async () => {
      const e = new Error('connect ECONNREFUSED');
      e.code = 'ECONNREFUSED';
      throw e;
    });
    await expect(
      fetchHtml({ url: 'https://example.com/', redis: null, checkRobotsFn: async () => {}, rateLimiterFn: async () => {}, fetcher, proxyPool: pool })
    ).rejects.toThrow('ECONNREFUSED');
    expect(markBad).toHaveBeenCalled();
    expect(fetcher.mock.calls[0][0].proxy.label).toBe('a.example:1');
    expect(isProxyFailure({ response: { status: 407 } })).toBe(true);
  });

  it('adds the proxy pool to the fetch strategy only for proxy jobs', () => {
    const pool = new ProxyPool([]);
    expect(fetchStrategyFor({ mode: 'static' }, { proxyPool: pool })).toEqual({});
    expect(fetchStrategyFor({ mode: 'static', useProxy: true }, { proxyPool: pool })).toEqual({ proxyPool: pool });
  });
});

describe('Proxied fetch end to end (local forward proxy)', () => {
  // A forward proxy that answers requests itself, so nothing leaves the machine
  let proxy;
  let port;
  const seen = [];
  beforeAll(async () => {
    process.env.ALLOW_PRIVATE_NETWORK_SCRAPING = 'true'; // the test proxy and fake host are local
    proxy = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers['proxy-authorization'] || null });
      if (req.url === 'http://shop.test/old') {
        res.writeHead(301, { Location: '/new' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<h1>via proxy ${req.url}</h1>`);
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    port = proxy.address().port;
  });
  afterAll(async () => {
    delete process.env.ALLOW_PRIVATE_NETWORK_SCRAPING;
    await new Promise((r) => proxy.close(r));
  });

  it('sends requests through the proxy with credentials and follows redirects hop by hop', async () => {
    const [p] = parseProxyList(`http://scraper:secret@127.0.0.1:${port}`);
    const res = await safeGet('http://shop.test/old', { viaProxy: p, timeout: 5000 });
    expect(res.status).toBe(200);
    expect(res.data).toBe('<h1>via proxy http://shop.test/new</h1>');
    expect(res.finalUrl).toBe('http://shop.test/new');
    expect(seen.map((s) => s.url)).toEqual(['http://shop.test/old', 'http://shop.test/new']);
    expect(seen[0].auth).toBe('Basic ' + Buffer.from('scraper:secret').toString('base64'));
  });
});
