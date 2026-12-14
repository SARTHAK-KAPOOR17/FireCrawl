import crypto from 'crypto';
import { ApiKey, ConflictError, NotFoundError } from '@scraper/shared';

export const API_KEY_PREFIX = 'fc_';
export const MAX_ACTIVE_KEYS = parseInt(process.env.MAX_API_KEYS_PER_USER || '10', 10);
const LAST_USED_RESOLUTION_MS = 60 * 1000;

export const hashApiKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
export const looksLikeApiKey = (value) => typeof value === 'string' && value.startsWith(API_KEY_PREFIX);

/** Creates a key. The plain key is returned only here and never stored. */
export async function createApiKey({ userId, name }, models = { ApiKey }) {
  const active = await models.ApiKey.countDocuments({ userId, revokedAt: null });
  if (active >= MAX_ACTIVE_KEYS) {
    throw new ConflictError(`You can have up to ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`);
  }
  const key = API_KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
  const doc = await models.ApiKey.create({
    userId,
    name,
    prefix: key.slice(0, 10),
    keyHash: hashApiKey(key),
  });
  return { apiKey: doc, key };
}

export async function listApiKeys({ userId }, models = { ApiKey }) {
  return models.ApiKey.find({ userId, revokedAt: null }).sort({ createdAt: -1 });
}

export async function revokeApiKey({ userId, keyId }, models = { ApiKey }) {
  const doc = await models.ApiKey.findOneAndUpdate(
    { _id: keyId, userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!doc) throw new NotFoundError('API key not found');
  return doc;
}

/** Finds the active key for a presented value and records its use (at most once a minute). */
export async function resolveApiKey(presented, models = { ApiKey }) {
  if (!looksLikeApiKey(presented) || presented.length > 200) return null;
  const doc = await models.ApiKey.findOne({ keyHash: hashApiKey(presented), revokedAt: null });
  if (!doc) return null;
  const now = new Date();
  models.ApiKey.updateOne(
    {
      _id: doc._id,
      $or: [{ lastUsedAt: null }, { lastUsedAt: { $lt: new Date(now - LAST_USED_RESOLUTION_MS) } }],
    },
    { $set: { lastUsedAt: now } }
  ).catch(() => {});
  return doc;
}
