import fs from 'fs';
import dns from 'dns';
import {
  SsrfBlockedError,
  InvalidUrlError,
  AppError,
  getUnsafeUrlReason,
  isBlockedIp,
  isBlockedHostLiteral,
  isPrivateNetworkScrapingAllowed,
} from '@scraper/shared';
import { logger } from '../utils/logger.js';

/**
 * Fetches pages with a real (headless) Chrome or Edge, for sites that build
 * their content with JavaScript. Uses the browser already installed on the
 * machine through puppeteer-core; nothing is downloaded.
 *
 * Every request the page makes (navigation, redirects, scripts, XHR) passes the
 * same address checks as static fetches. Remaining gap, documented in the
 * README: Chrome resolves hostnames itself, so a DNS answer that changes
 * between our check and Chrome's connection (DNS rebinding) is not caught.
 */

const NAV_TIMEOUT_MS = () => parseInt(process.env.BROWSER_NAV_TIMEOUT_MS || '30000', 10);
const MAX_PAGES = () => parseInt(process.env.BROWSER_MAX_PAGES || '2', 10);
const MAX_HTML_BYTES = () => parseInt(process.env.MAX_RESPONSE_BYTES || String(5 * 1024 * 1024), 10);
// Not needed to read a page's text, and the bulk of its bytes
const SKIPPED_RESOURCES = new Set(['image', 'media', 'font']);

const CANDIDATE_PATHS = {
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
};

export function findBrowserExecutable({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  if (env.CHROME_PATH) return exists(env.CHROME_PATH) ? env.CHROME_PATH : null;
  return (CANDIDATE_PATHS[platform] || []).find((p) => exists(p)) || null;
}

export class BrowserUnavailableError extends AppError {
  constructor(message) {
    super(message, { code: 'BROWSER_UNAVAILABLE', statusCode: 503, retryable: false });
  }
}

/** Checks one URL the browser wants to load. Returns an error, or null if allowed. */
export async function checkBrowserRequest(rawUrl, { lookup = dns.promises.lookup, hostCache = new Map() } = {}) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return new InvalidUrlError('Malformed URL', { url: rawUrl });
  }
  // In-page data the browser produces itself never touches the network
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return null;
  const reason = getUnsafeUrlReason(rawUrl);
  if (reason) {
    return isBlockedHostLiteral(u.hostname)
      ? new SsrfBlockedError(reason, { url: rawUrl })
      : new InvalidUrlError(reason, { url: rawUrl });
  }
  if (isPrivateNetworkScrapingAllowed()) return null;

  const host = u.hostname;
  if (!hostCache.has(host)) {
    hostCache.set(
      host,
      lookup(host, { all: true }).then(
        (addrs) => addrs.some((a) => isBlockedIp(a.address)),
        () => false // unresolvable: let the browser fail the request normally
      )
    );
  }
  return (await hostCache.get(host))
    ? new SsrfBlockedError(`Refusing to connect: ${host} resolves to a non-public address`, { hostname: host })
    : null;
}

let browserPromise = null;
let activePages = 0;
const waiting = [];

async function acquireSlot() {
  if (activePages < MAX_PAGES()) {
    activePages++;
    return;
  }
  await new Promise((resolve) => waiting.push(resolve));
  activePages++;
}

function releaseSlot() {
  activePages--;
  const next = waiting.shift();
  if (next) next();
}

async function getBrowser() {
  if (!browserPromise) {
    const executablePath = findBrowserExecutable();
    if (!executablePath) {
      throw new BrowserUnavailableError(
        'Dynamic mode needs Chrome or Edge installed on the worker machine (or CHROME_PATH set).'
      );
    }
    browserPromise = (async () => {
      const { default: puppeteer } = await import('puppeteer-core');
      const args = ['--disable-dev-shm-usage', '--disable-background-networking', '--no-first-run', '--mute-audio'];
      // Containers often need this; keep the sandbox everywhere else
      if (process.env.BROWSER_NO_SANDBOX === 'true') args.push('--no-sandbox');
      const browser = await puppeteer.launch({ executablePath, headless: true, args });
      browser.on('disconnected', () => {
        browserPromise = null;
      });
      logger.info({ executablePath }, 'Headless browser started for dynamic mode');
      return browser;
    })().catch((err) => {
      browserPromise = null;
      throw err;
    });
  }
  return browserPromise;
}

/**
 * Builds a fetcher (see pageFetcher.fetchHtml) that renders the page in the
 * browser, optionally waiting for a selector to appear.
 */
export function createBrowserFetcher({ waitForSelector = null } = {}) {
  return async function browserFetch({ url, userAgent, proxy = null }) {
    const browser = await getBrowser();
    await acquireSlot();
    let context = null;
    try {
      // A fresh context per page: no cookies or storage shared between jobs/users
      context = await browser.createBrowserContext(proxy ? { proxyServer: proxy.server } : {});
      const page = await context.newPage();
      if (proxy?.username) await page.authenticate({ username: proxy.username, password: proxy.password || '' });
      await page.setUserAgent(userAgent);
      await page.setJavaScriptEnabled(true);
      // Sockets and peer connections are not covered by request interception
      await page.evaluateOnNewDocument(() => {
        for (const name of ['WebSocket', 'RTCPeerConnection', 'webkitRTCPeerConnection']) {
          try {
            Object.defineProperty(window, name, { value: undefined, configurable: false });
          } catch (_) {}
        }
      });

      const hostCache = new Map();
      let blockedNavigation = null;
      await page.setRequestInterception(true);
      page.on('request', async (req) => {
        try {
          if (SKIPPED_RESOURCES.has(req.resourceType())) return void (await req.abort('blockedbyclient'));
          const problem = await checkBrowserRequest(req.url(), { hostCache });
          if (problem) {
            if (req.isNavigationRequest() && req.frame() === page.mainFrame()) blockedNavigation = problem;
            return void (await req.abort('blockedbyclient'));
          }
          await req.continue();
        } catch (_) {
          // The request may already be handled if the page closed
        }
      });

      let response;
      try {
        response = await page.goto(url, { waitUntil: 'networkidle2', timeout: NAV_TIMEOUT_MS() });
      } catch (err) {
        if (blockedNavigation) throw blockedNavigation;
        throw err; // timeouts and network errors stay retryable
      }
      if (blockedNavigation) throw blockedNavigation;

      if (waitForSelector) {
        await page.waitForSelector(waitForSelector, { timeout: NAV_TIMEOUT_MS() }).catch(() => {
          // Extraction then reports what is missing, the same as for static pages
        });
      }

      const html = await page.content();
      if (Buffer.byteLength(html) > MAX_HTML_BYTES()) {
        throw new AppError('Rendered page is larger than the response size limit', {
          code: 'RESPONSE_TOO_LARGE',
          statusCode: 413,
        });
      }
      return { html, status: response?.status() ?? null, finalUrl: page.url() };
    } finally {
      if (context) await context.close().catch(() => {});
      releaseSlot();
    }
  };
}

export async function closeBrowser() {
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
  } catch (_) {}
  browserPromise = null;
}
