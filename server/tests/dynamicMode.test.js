import { describe, it, expect, jest } from '@jest/globals';
import {
  checkBrowserRequest,
  findBrowserExecutable,
  createBrowserFetcher,
} from '../../worker/src/services/browserFetcher.js';
import { fetchStrategyFor } from '../../worker/src/processor.js';

const publicDns = jest.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
const internalDns = jest.fn(async () => [{ address: '10.0.0.5', family: 4 }]);

describe('Browser request guard', () => {
  it('allows public hosts and in-page data', async () => {
    expect(await checkBrowserRequest('https://example.com/app.js', { lookup: publicDns })).toBeNull();
    expect(await checkBrowserRequest('data:text/plain,hi', { lookup: publicDns })).toBeNull();
    expect(await checkBrowserRequest('blob:https://example.com/1', { lookup: publicDns })).toBeNull();
  });

  it('blocks private IP literals and cloud metadata', async () => {
    expect((await checkBrowserRequest('http://169.254.169.254/latest/meta-data'))?.name).toBe('SsrfBlockedError');
    expect((await checkBrowserRequest('http://127.0.0.1:27017/'))?.name).toBe('SsrfBlockedError');
  });

  it('blocks hostnames that resolve to internal addresses', async () => {
    const err = await checkBrowserRequest('https://sneaky.example/api', { lookup: internalDns });
    expect(err?.name).toBe('SsrfBlockedError');
  });

  it('rejects non-web schemes', async () => {
    expect(await checkBrowserRequest('file:///C:/Windows/win.ini')).not.toBeNull();
  });

  it('resolves each host once per page', async () => {
    const lookup = jest.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    const hostCache = new Map();
    await checkBrowserRequest('https://example.com/a.js', { lookup, hostCache });
    await checkBrowserRequest('https://example.com/b.css', { lookup, hostCache });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

describe('Browser detection', () => {
  it('uses CHROME_PATH when it exists', () => {
    const exists = (p) => p === 'D:/chrome.exe';
    expect(findBrowserExecutable({ env: { CHROME_PATH: 'D:/chrome.exe' }, platform: 'win32', exists })).toBe('D:/chrome.exe');
    expect(findBrowserExecutable({ env: { CHROME_PATH: 'D:/missing.exe' }, platform: 'win32', exists })).toBeNull();
  });

  it('falls back to standard install locations', () => {
    const exists = (p) => p.includes('msedge');
    expect(findBrowserExecutable({ env: {}, platform: 'win32', exists })).toMatch(/msedge\.exe$/);
    expect(findBrowserExecutable({ env: {}, platform: 'linux', exists: () => false })).toBeNull();
  });
});

describe('Fetch strategy', () => {
  it('uses the plain HTTP fetch for static jobs', () => {
    expect(fetchStrategyFor({ mode: 'static' })).toEqual({});
  });

  it('renders dynamic jobs in a browser with a separate cache', () => {
    const s = fetchStrategyFor({ mode: 'dynamic', waitForSelector: '.quote' });
    expect(typeof s.fetcher).toBe('function');
    expect(s.cacheNamespace).toBe('dynamic');
  });

  it('creates a fetcher without launching a browser', () => {
    expect(typeof createBrowserFetcher()).toBe('function');
  });
});
