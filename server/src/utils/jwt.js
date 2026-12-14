import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { AppError, ErrorCodes } from '@scraper/shared';

const MIN_SECRET_LENGTH = 32;

// Only used under Jest (NODE_ENV=test): a random per-process secret, never a known value.
let testSecret = null;

/**
 * Resolves the JWT signing secret at call time (not at import time), so it always
 * reflects the loaded environment. There is deliberately no hard-coded fallback:
 * a secret committed to source would let anyone forge tokens for any user.
 * @returns {string}
 */
function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= MIN_SECRET_LENGTH) {
    return secret;
  }

  if (!secret && process.env.NODE_ENV === 'test') {
    if (!testSecret) {
      testSecret = crypto.randomBytes(48).toString('hex');
    }
    return testSecret;
  }

  throw new AppError(
    `JWT_SECRET must be set to a random string of at least ${MIN_SECRET_LENGTH} characters`,
    { code: ErrorCodes.INTERNAL_ERROR, statusCode: 500, isOperational: false }
  );
}

/**
 * Throws at startup if the JWT secret is missing or too short.
 */
export const assertJwtConfigured = () => {
  getSecret();
};

export const generateToken = (user) => {
  return jwt.sign(
    {
      userId: user._id.toString(),
      email: user.email,
    },
    getSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
      algorithm: 'HS256',
    }
  );
};

export const verifyToken = (token) => {
  return jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
};
