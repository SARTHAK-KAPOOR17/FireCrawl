import http from 'http';
import jwt from 'jsonwebtoken';
import { isBlockedIp, isBlockedHostLiteral, getUnsafeUrlReason } from '@scraper/shared';
import { generateToken, verifyToken } from '../src/utils/jwt.js';
import { validate } from '../src/middlewares/validate.js';
import { escapeRegex } from '../src/modules/jobs/jobs.service.js';
import {
  createJobSchema,
  paginationQuerySchema,
  resultsQuerySchema,
} from '../src/modules/jobs/jobs.validation.js';
import { safeGet } from '../../worker/src/services/safeHttp.js';

describe('Security hardening', () => {
  describe('JWT secret handling', () => {
    const user = { _id: '507f1f77bcf86cd799439011', email: 'a@example.com' };

    it('rejects tokens signed with the former hard-coded fallback secret', () => {
      const forged = jwt.sign({ userId: user._id }, 'dev_jwt_secret_firecrawl_super_secure');
      expect(() => verifyToken(forged)).toThrow();
    });

    it('round-trips tokens it issued', () => {
      expect(verifyToken(generateToken(user)).userId).toBe(user._id);
    });

    it('refuses a JWT_SECRET that is too short', () => {
      const original = process.env.JWT_SECRET;
      process.env.JWT_SECRET = 'short';
      try {
        expect(() => generateToken(user)).toThrow(/JWT_SECRET/);
      } finally {
        if (original === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = original;
      }
    });

    it('rejects alg "none" tokens', () => {
      const unsigned = jwt.sign({ userId: user._id }, null, { algorithm: 'none' });
      expect(() => verifyToken(unsigned)).toThrow();
    });
  });

  describe('SSRF address classification', () => {
    it.each([
      '127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.0.1', '169.254.169.254',
      '100.64.1.1', '0.0.0.0', '::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    ])('blocks %s', (ip) => {
      expect(isBlockedIp(ip)).toBe(true);
    });

    it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows public %s', (ip) => {
      expect(isBlockedIp(ip)).toBe(false);
    });

    it('blocks localhost names and bracketed IPv6 literals', () => {
      expect(isBlockedHostLiteral('localhost')).toBe(true);
      expect(isBlockedHostLiteral('api.localhost')).toBe(true);
      expect(isBlockedHostLiteral('[::1]')).toBe(true);
      expect(isBlockedHostLiteral('example.com')).toBe(false);
    });

    it('rejects non-http schemes, credentials, and encoded loopback forms', () => {
      expect(getUnsafeUrlReason('file:///etc/passwd')).toMatch(/http/);
      expect(getUnsafeUrlReason('http://user:pass@example.com/')).toMatch(/credentials/);
      expect(getUnsafeUrlReason('http://2130706433/')).toMatch(/private/);
      expect(getUnsafeUrlReason('http://0x7f.1/')).toMatch(/private/);
      expect(getUnsafeUrlReason('https://example.com/page')).toBeNull();
    });

    it('rejects internal URLs at job creation', () => {
      const base = { name: 'x', selectors: { title: 'h1' } };
      expect(createJobSchema.safeParse({ ...base, urls: ['http://169.254.169.254/'] }).success).toBe(false);
      expect(createJobSchema.safeParse({ ...base, urls: ['http://localhost:27017/'] }).success).toBe(false);
      expect(createJobSchema.safeParse({ ...base, urls: ['https://example.com/'] }).success).toBe(true);
    });
  });

  describe('SSRF-safe HTTP client', () => {
    let target;
    let redirector;
    const port = (s) => s.address().port;

    beforeAll(async () => {
      target = http.createServer((req, res) => res.end('INTERNAL SECRET')).listen(0);
      redirector = http
        .createServer((req, res) => {
          // Re-enable the guard after the first hop has been allowed
          process.env.ALLOW_PRIVATE_NETWORK_SCRAPING = 'false';
          res.writeHead(302, { Location: `http://127.0.0.1:${port(target)}/` });
          res.end();
        })
        .listen(0);
      await new Promise((r) => setTimeout(r, 50));
    });

    afterAll(() => {
      delete process.env.ALLOW_PRIVATE_NETWORK_SCRAPING;
      target.close();
      redirector.close();
    });

    it('blocks literal loopback targets with a non-retryable SSRF_BLOCKED error', async () => {
      await expect(safeGet(`http://127.0.0.1:${port(target)}/`)).rejects.toMatchObject({
        code: 'SSRF_BLOCKED',
        retryable: false,
      });
    });

    it('blocks redirects that lead to internal addresses', async () => {
      process.env.ALLOW_PRIVATE_NETWORK_SCRAPING = 'true';
      await expect(safeGet(`http://127.0.0.1:${port(redirector)}/`)).rejects.toMatchObject({
        code: 'SSRF_BLOCKED',
        retryable: false,
      });
    });

    it('rejects unsupported schemes as INVALID_URL', async () => {
      await expect(safeGet('file:///etc/passwd')).rejects.toMatchObject({ code: 'INVALID_URL' });
    });

    it('allows private targets only when explicitly opted in', async () => {
      process.env.ALLOW_PRIVATE_NETWORK_SCRAPING = 'true';
      const res = await safeGet(`http://127.0.0.1:${port(target)}/`);
      expect(res.data).toBe('INTERNAL SECRET');
      delete process.env.ALLOW_PRIVATE_NETWORK_SCRAPING;
    });
  });

  describe('Search input handling', () => {
    it('escapes regex metacharacters so input is matched literally', () => {
      expect(() => new RegExp(escapeRegex('('))).not.toThrow();
      const re = new RegExp(escapeRegex('(a+)+$'), 'i');
      expect(re.test('x(a+)+$y')).toBe(true);
      expect(re.test('aaaa')).toBe(false);
    });

    it('caps search length', () => {
      expect(resultsQuerySchema.safeParse({ search: 'a'.repeat(201) }).success).toBe(false);
    });
  });

  describe('Query-string validation', () => {
    const run = (schema, query) => {
      const req = { query, body: {} };
      let error;
      validate({ query: schema })(req, {}, (err) => {
        error = err;
      });
      return { req, error };
    };

    it('rejects invalid pagination values', () => {
      expect(run(paginationQuerySchema, { page: '-1' }).error).toBeDefined();
      expect(run(paginationQuerySchema, { limit: 'abc' }).error).toBeDefined();
      expect(run(paginationQuerySchema, { limit: '1000' }).error).toBeDefined();
    });

    it('coerces valid query values', () => {
      const { req, error } = run(paginationQuerySchema, { page: '2', limit: '5' });
      expect(error).toBeUndefined();
      expect(req.query).toEqual({ page: 2, limit: 5 });
    });
  });
});
