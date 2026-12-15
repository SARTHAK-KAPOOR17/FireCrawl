import mongoose from 'mongoose';

const providerSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: ['google', 'github'],
      required: true,
    },
    providerId: {
      type: String,
      required: true,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    passwordHash: {
      type: String,
      required: false,
    },
    name: {
      type: String,
      trim: true,
      default: '',
    },
    avatarUrl: {
      type: String,
      trim: true,
      default: '',
    },
    providers: [providerSchema],
    // Record of consent to the Terms and Privacy Policy (email signups accept via checkbox)
    termsAcceptedAt: {
      type: Date,
      default: null,
    },
    termsVersion: {
      type: String,
      default: null,
    },
    // Sessions issued before this time are rejected (set when the password changes)
    passwordChangedAt: { type: Date, default: null },
    // One-time links: only hashes are stored, never the tokens themselves
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    emailVerifyTokenHash: { type: String, select: false },
    emailVerifyExpires: { type: Date, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.hasPassword = Boolean(ret.passwordHash);
        delete ret.passwordHash;
        delete ret.passwordResetTokenHash;
        delete ret.passwordResetExpires;
        delete ret.emailVerifyTokenHash;
        delete ret.emailVerifyExpires;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.index(
  { 'providers.provider': 1, 'providers.providerId': 1 },
  { unique: true, sparse: true }
);

export const User = mongoose.models.User || mongoose.model('User', userSchema);
