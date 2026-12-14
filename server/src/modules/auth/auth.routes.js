import { Router } from 'express';
import { loginLimiter, accountActionLimiter } from '../../middlewares/rateLimit.js';
import './passport.js';
import {
  signupHandler,
  loginHandler,
  getMeHandler,
  deleteMeHandler,
  initiateGoogleAuth,
  handleGoogleCallback,
  initiateGithubAuth,
  handleGithubCallback,
  exchangeCodeHandler,
} from './auth.controller.js';
import { validate } from '../../middlewares/validate.js';
import { authenticate } from '../../middlewares/auth.js';
import { listApiKeysHandler, createApiKeyHandler, revokeApiKeyHandler } from '../apiKeys/apiKeys.controller.js';
import { asyncHandler } from '../../exceptions/asyncHandler.js';
import {
  signupSchema,
  loginSchema,
  deleteAccountSchema,
  createApiKeySchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.validation.js';
import {
  forgotPasswordHandler,
  resetPasswordHandler,
  verifyEmailHandler,
  resendVerificationHandler,
  exportAccountHandler,
} from './accountEmail.controller.js';

const router = Router();
const limitAccount = accountActionLimiter;

// Email Authentication routes
router.post('/signup', limitAccount, validate(signupSchema), asyncHandler(signupHandler));
router.post('/login', loginLimiter, validate(loginSchema), asyncHandler(loginHandler));
router.get('/me', authenticate, asyncHandler(getMeHandler));
// Self-service data deletion: removes the account and all jobs, runs and results
router.delete('/me', authenticate, validate(deleteAccountSchema), asyncHandler(deleteMeHandler));

// Password reset and email verification (links are emailed)
router.post('/forgot-password', limitAccount, validate(forgotPasswordSchema), asyncHandler(forgotPasswordHandler));
router.post('/reset-password', limitAccount, validate(resetPasswordSchema), asyncHandler(resetPasswordHandler));
router.post('/verify-email', limitAccount, validate(verifyEmailSchema), asyncHandler(verifyEmailHandler));
router.post('/verify-email/resend', authenticate, limitAccount, asyncHandler(resendVerificationHandler));

// Download everything stored about the account
router.get('/me/export', authenticate, asyncHandler(exportAccountHandler));

// Personal API keys (session only: a key cannot create or revoke keys)
router.get('/api-keys', authenticate, asyncHandler(listApiKeysHandler));
router.post('/api-keys', authenticate, validate(createApiKeySchema), asyncHandler(createApiKeyHandler));
router.delete('/api-keys/:keyId', authenticate, asyncHandler(revokeApiKeyHandler));

// Google OAuth routes
router.get('/google', asyncHandler(initiateGoogleAuth));
router.get('/google/callback', asyncHandler(handleGoogleCallback));

// GitHub OAuth routes
router.get('/github', asyncHandler(initiateGithubAuth));
router.get('/github/callback', asyncHandler(handleGithubCallback));

// Secure token handoff exchange
router.post('/oauth/exchange', limitAccount, asyncHandler(exchangeCodeHandler));

export default router;
