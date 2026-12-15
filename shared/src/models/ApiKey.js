import mongoose from 'mongoose';

/**
 * A personal API key. Only a SHA-256 hash of the key is stored; the key itself
 * is shown to the user once, when created. Keys are high-entropy random
 * values, so a fast hash is enough (no password-style stretching needed).
 */
const apiKeySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // First characters of the key, so users can tell keys apart
    prefix: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

apiKeySchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.keyHash;
    delete ret.__v;
    return ret;
  },
});

export const ApiKey = mongoose.models.ApiKey || mongoose.model('ApiKey', apiKeySchema);
