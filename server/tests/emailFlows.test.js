import { describe, it, expect, jest } from '@jest/globals';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  requestPasswordReset,
  resetPassword,
  sendVerificationEmail,
  verifyEmail,
  isTokenStale,
  RESET_TTL_MS,
} from '../src/modules/auth/emailFlows.js';
import { sendMail, maskEmail } from '../src/utils/mailer.js';
import { forgotPasswordSchema, resetPasswordSchema } from '../src/modules/auth/auth.validation.js';

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

/** In-memory User model supporting the queries the flows use. */
function userModels(initial = []) {
  const users = initial.map((u) => ({ ...u }));
  const matches = (u, q) =>
    Object.entries(q).every(([k, v]) => {
      if (v && typeof v === 'object' && '$gt' in v) return u[k] && u[k] > v.$gt;
      return String(u[k]) === String(v);
    });
  return {
    users,
    User: {
      findOne: jest.fn(async (q) => users.find((u) => matches(u, q)) || null),
      updateOne: jest.fn(async ({ _id }, update) => {
        const u = users.find((x) => x._id === _id);
        Object.assign(u, update.$set || {});
        for (const k of Object.keys(update.$unset || {})) delete u[k];
        return { modifiedCount: 1 };
      }),
    },
  };
}

const linkToken = (mail) => mail.mock.calls.at(-1)[0].text.match(/token=([A-Za-z0-9_-]+)/)[1];

describe('Password reset', () => {
  it('emails a one-time link and stores only its hash', async () => {
    const models = userModels([{ _id: 'u1', email: 'a@example.com' }]);
    const mail = jest.fn();
    await requestPasswordReset({ email: ' A@Example.com ' }, { models, mail });
    const token = linkToken(mail);
    expect(mail.mock.calls[0][0].to).toBe('a@example.com');
    expect(models.users[0].passwordResetTokenHash).toBe(sha(token));
    expect(JSON.stringify(models.users[0])).not.toContain(token);
  });

  it('answers the same way for unknown emails, sending nothing', async () => {
    const mail = jest.fn();
    await expect(requestPasswordReset({ email: 'nobody@example.com' }, { models: userModels(), mail })).resolves.toBeUndefined();
    expect(mail).not.toHaveBeenCalled();
  });

  it('limits reset emails per address', async () => {
    const models = userModels([{ _id: 'u1', email: 'a@example.com' }]);
    const counts = new Map();
    const redis = { incr: async (k) => counts.set(k, (counts.get(k) || 0) + 1).get(k), expire: async () => {} };
    const mail = jest.fn();
    for (let i = 0; i < 5; i++) await requestPasswordReset({ email: 'a@example.com' }, { models, mail, redis });
    expect(mail).toHaveBeenCalledTimes(3);
  });

  it('sets the new password once, then the link stops working', async () => {
    const models = userModels([{ _id: 'u1', email: 'a@example.com' }]);
    const mail = jest.fn();
    await requestPasswordReset({ email: 'a@example.com' }, { models, mail });
    const token = linkToken(mail);
    await resetPassword({ token, password: 'new-password-123' }, { models });
    const u = models.users[0];
    expect(await bcrypt.compare('new-password-123', u.passwordHash)).toBe(true);
    expect(u.passwordChangedAt).toBeInstanceOf(Date);
    expect(u.passwordResetTokenHash).toBeUndefined();
    await expect(resetPassword({ token, password: 'again-123456' }, { models })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects expired links', async () => {
    let t = 1_000_000;
    const models = userModels([{ _id: 'u1', email: 'a@example.com' }]);
    const mail = jest.fn();
    await requestPasswordReset({ email: 'a@example.com' }, { models, mail, now: () => t });
    t += RESET_TTL_MS + 1;
    await expect(resetPassword({ token: linkToken(mail), password: 'x'.repeat(10) }, { models, now: () => t })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('signs out sessions issued before the change', () => {
    const user = { passwordChangedAt: new Date(2_000_000_000 * 1000) };
    expect(isTokenStale({ iat: 1_999_999_999 }, user)).toBe(true);
    expect(isTokenStale({ iat: 2_000_000_000 }, user)).toBe(false);
    expect(isTokenStale({ iat: 1 }, {})).toBe(false);
  });

  it('validates input', () => {
    expect(forgotPasswordSchema.safeParse({ email: 'nope' }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ token: 'x'.repeat(43), password: 'short' }).success).toBe(false);
  });
});

describe('Email verification', () => {
  it('verifies with the emailed link', async () => {
    const models = userModels([{ _id: 'u1', email: 'a@example.com', isEmailVerified: false }]);
    const mail = jest.fn();
    expect(await sendVerificationEmail(models.users[0], { models, mail })).toBe(true);
    await verifyEmail({ token: linkToken(mail) }, { models });
    expect(models.users[0].isEmailVerified).toBe(true);
    await expect(verifyEmail({ token: linkToken(mail) }, { models })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('does not email verified users', async () => {
    const mail = jest.fn();
    expect(await sendVerificationEmail({ _id: 'u', isEmailVerified: true }, { models: userModels(), mail })).toBe(false);
    expect(mail).not.toHaveBeenCalled();
  });
});

describe('Mailer', () => {
  it('logs instead of sending in development without SMTP, and refuses in production', async () => {
    expect(await sendMail({ to: 'a@example.com', subject: 's', text: 't' }, { env: { NODE_ENV: 'development' }, transport: null })).toBe('logged');
    expect(await sendMail({ to: 'a@example.com', subject: 's', text: 't' }, { env: { NODE_ENV: 'production' }, transport: null })).toBe('skipped');
  });
  it('sends through SMTP when configured', async () => {
    const t = { sendMail: jest.fn(async () => ({})) };
    expect(await sendMail({ to: 'a@example.com', subject: 's', text: 't' }, { env: { MAIL_FROM: 'x@y.z' }, transport: Promise.resolve(t) })).toBe('sent');
    expect(t.sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'x@y.z', to: 'a@example.com' }));
  });
  it('masks addresses for logs', () => {
    expect(maskEmail('alice@example.com')).toBe('a***@example.com');
  });
});

describe('Selector limits', () => {
  it('rejects oversized selectors and too many fields', async () => {
    const { createJobSchema } = await import('../src/modules/jobs/jobs.validation.js');
    const base = { name: 'x', urls: ['https://example.com/'] };
    expect(createJobSchema.safeParse({ ...base, selectors: { a: ':not('.repeat(200) } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}`, 'h1']));
    expect(createJobSchema.safeParse({ ...base, selectors: many }).success).toBe(false);
    expect(createJobSchema.safeParse({ ...base, selectors: { title: 'h1' } }).success).toBe(true);
  });
});
