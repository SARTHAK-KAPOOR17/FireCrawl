import { z } from 'zod';

export const signupSchema = z.object({
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  name: z.string().trim().max(100, 'Name is too long').optional(),
  // Consent must be an explicit, affirmative choice (an unticked box by default in the UI)
  acceptTerms: z.literal(true, {
    message: 'You must confirm your age and accept the Terms of Service and Privacy Policy',
  }),
  termsVersion: z.string().trim().max(40).optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(254),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(8, 'Password must be at least 8 characters long').max(200),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(20).max(200),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'Give the key a name').max(60),
});

export const deleteAccountSchema = z.object({
  // Typed by the user as confirmation; must match the account email
  confirmEmail: z.string().trim().email('Enter your account email to confirm'),
  // Required for accounts that have a password
  password: z.string().max(200).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});
