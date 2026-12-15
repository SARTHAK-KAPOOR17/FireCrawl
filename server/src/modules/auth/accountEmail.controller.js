import { requestPasswordReset, resetPassword, sendVerificationEmail, verifyEmail } from './emailFlows.js';
import { streamAccountExport } from './dataExport.js';
import { generateToken } from '../../utils/jwt.js';
import { redis } from '../../config/redis.js';
import { User } from '../../models/User.js';
import { disconnectUserSockets } from '../../realtime/index.js';

export const forgotPasswordHandler = async (req, res) => {
  await requestPasswordReset({ email: req.body.email }, { redis });
  // Same answer whether or not the address has an account
  return res.status(200).json({
    success: true,
    message: 'If an account exists for that email, a reset link is on its way.',
  });
};

export const resetPasswordHandler = async (req, res) => {
  const user = await resetPassword(req.body);
  disconnectUserSockets(user._id.toString());
  // Older sessions are now rejected; sign this browser in with a fresh token
  const fresh = await User.findById(user._id);
  return res.status(200).json({ success: true, token: generateToken(fresh), user: fresh.toJSON() });
};

export const verifyEmailHandler = async (req, res) => {
  await verifyEmail(req.body);
  return res.status(200).json({ success: true });
};

export const resendVerificationHandler = async (req, res) => {
  const sent = await sendVerificationEmail(req.user);
  return res.status(200).json({ success: true, sent });
};

export const exportAccountHandler = async (req, res) => {
  await streamAccountExport({ userId: req.user._id, res });
};
