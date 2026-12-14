import { AuthenticationError } from '@scraper/shared';
import { verifyToken } from '../utils/jwt.js';
import { User } from '../models/User.js';
import { resolveApiKey, looksLikeApiKey } from '../modules/apiKeys/apiKeys.service.js';
import { isTokenStale } from '../modules/auth/emailFlows.js';

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AuthenticationError('Authentication required. No token provided.');
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = verifyToken(token);
    } catch (err) {
      throw new AuthenticationError('Invalid or expired token');
    }

    const user = await User.findById(decoded.userId).select('-passwordHash');
    if (!user) {
      throw new AuthenticationError('User no longer exists');
    }
    if (isTokenStale(decoded, user)) {
      throw new AuthenticationError('Your password was changed. Please sign in again.');
    }

    req.user = user;
    req.authMethod = 'session';
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Accepts either a signed-in session token or a personal API key
 * ("Authorization: Bearer fc_..." or "X-API-Key: fc_..."). Used only for the
 * jobs API: account actions (deletion, key management) require a session.
 */
export const authenticateSessionOrApiKey = async (req, res, next) => {
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  const presented = req.headers['x-api-key'] || (looksLikeApiKey(bearer) ? bearer : null);
  if (!presented) return authenticate(req, res, next);

  try {
    const key = await resolveApiKey(String(presented));
    if (!key) throw new AuthenticationError('Invalid or revoked API key');
    const user = await User.findById(key.userId).select('-passwordHash');
    if (!user) throw new AuthenticationError('User no longer exists');
    req.user = user;
    req.authMethod = 'apiKey';
    req.apiKeyId = key._id;
    next();
  } catch (error) {
    next(error);
  }
};
