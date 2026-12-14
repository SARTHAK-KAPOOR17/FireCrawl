import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { ValidationError } from '@scraper/shared';
import { User } from '../../models/User.js';
import { sendMail } from '../../utils/mailer.js';
import { logger } from '../../utils/logger.js';

export const RESET_TTL_MS = 60 * 60 * 1000;
export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_REQUESTS_PER_HOUR = 3;

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const clientUrl = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

const FOOTER =
  '\n\nThis is an account email from FireCrawl. We only send these when you or someone using your email address asks for them; there is no mailing list to unsubscribe from.';

/**
 * Starts a password reset. Always resolves the same way whether or not the
 * email has an account, so the response cannot reveal who is registered.
 */
export async function requestPasswordReset({ email }, { models = { User }, redis = null, mail = sendMail, now = () => Date.now() } = {}) {
  const normalized = String(email).toLowerCase().trim();

  if (redis) {
    const key = `pwreset:${hashToken(normalized)}:${Math.floor(now() / 3600000)}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 3600);
    if (count > RESET_REQUESTS_PER_HOUR) {
      logger.warn('Password reset rate limit reached for an address');
      return;
    }
  }

  const user = await models.User.findOne({ email: normalized });
  if (!user) return;

  const token = newToken();
  await models.User.updateOne(
    { _id: user._id },
    { $set: { passwordResetTokenHash: hashToken(token), passwordResetExpires: new Date(now() + RESET_TTL_MS) } }
  );
  const link = `${clientUrl()}/reset-password?token=${token}`;
  await mail({
    to: user.email,
    subject: 'Reset your FireCrawl password',
    text: `Someone asked to reset the password for this FireCrawl account.\n\nTo choose a new password, open this link within 1 hour:\n${link}\n\nIf this wasn't you, ignore this email; your password stays the same.${FOOTER}`,
  });
}

/**
 * Sets a new password from a reset link. The link works once, and every
 * existing session is signed out (tokens issued before now stop working).
 */
export async function resetPassword({ token, password }, { models = { User }, now = () => Date.now() } = {}) {
  const user = await models.User.findOne({
    passwordResetTokenHash: hashToken(String(token)),
    passwordResetExpires: { $gt: new Date(now()) },
  });
  if (!user) throw new ValidationError('This reset link is invalid or has expired. Request a new one.');

  const passwordHash = await bcrypt.hash(password, await bcrypt.genSalt(10));
  await models.User.updateOne(
    { _id: user._id },
    {
      $set: { passwordHash, passwordChangedAt: new Date(now()), isEmailVerified: true },
      $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 },
    }
  );
  logger.info({ userId: user._id }, 'Password reset completed');
  return user;
}

/** Emails a verification link to a user whose address is not yet verified. */
export async function sendVerificationEmail(user, { models = { User }, mail = sendMail, now = () => Date.now() } = {}) {
  if (user.isEmailVerified) return false;
  const token = newToken();
  await models.User.updateOne(
    { _id: user._id },
    { $set: { emailVerifyTokenHash: hashToken(token), emailVerifyExpires: new Date(now() + VERIFY_TTL_MS) } }
  );
  const link = `${clientUrl()}/verify-email?token=${token}`;
  await mail({
    to: user.email,
    subject: 'Confirm your email for FireCrawl',
    text: `Please confirm this is your email address by opening this link within 24 hours:\n${link}\n\nIf you didn't create a FireCrawl account, you can ignore this email.${FOOTER}`,
  });
  return true;
}

export async function verifyEmail({ token }, { models = { User }, now = () => Date.now() } = {}) {
  const user = await models.User.findOne({
    emailVerifyTokenHash: hashToken(String(token)),
    emailVerifyExpires: { $gt: new Date(now()) },
  });
  if (!user) throw new ValidationError('This verification link is invalid or has expired.');
  await models.User.updateOne(
    { _id: user._id },
    { $set: { isEmailVerified: true }, $unset: { emailVerifyTokenHash: 1, emailVerifyExpires: 1 } }
  );
  return user;
}

/** True when a session token was issued before the user's last password change. */
export function isTokenStale(decoded, user) {
  if (!user?.passwordChangedAt || !decoded?.iat) return false;
  return decoded.iat < Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
}
