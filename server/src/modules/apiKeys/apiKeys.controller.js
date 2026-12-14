import { createApiKey, listApiKeys, revokeApiKey } from './apiKeys.service.js';

export const listApiKeysHandler = async (req, res) => {
  const keys = await listApiKeys({ userId: req.user._id });
  return res.status(200).json({ success: true, keys });
};

export const createApiKeyHandler = async (req, res) => {
  const { apiKey, key } = await createApiKey({ userId: req.user._id, name: req.body.name });
  // The only time the full key is ever returned
  return res.status(201).json({ success: true, apiKey, key });
};

export const revokeApiKeyHandler = async (req, res) => {
  await revokeApiKey({ userId: req.user._id, keyId: req.params.keyId });
  return res.status(200).json({ success: true });
};
