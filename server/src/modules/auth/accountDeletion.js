import bcrypt from 'bcryptjs';
import {
  Job,
  JobRun,
  Result,
  ApiKey,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@scraper/shared';
import { User } from '../../models/User.js';
import { removeJobSchedule } from '../jobs/jobs.scheduler.js';

/**
 * Permanently deletes a user and everything they own (jobs, runs, results).
 *
 * Guards against accidental or token-theft deletion: the caller must type the
 * account email, and password accounts must also re-enter the password.
 * Refuses while a run is active, so the worker cannot write results for a user
 * that no longer exists.
 */
export async function deleteAccount(
  { userId, confirmEmail, password },
  models = { User, Job, JobRun, Result, ApiKey },
  { removeSchedule = removeJobSchedule } = {}
) {
  const user = await models.User.findById(userId);
  if (!user) {
    throw new NotFoundError('Account not found');
  }

  if (String(confirmEmail || '').trim().toLowerCase() !== user.email) {
    throw new ValidationError('The email you typed does not match this account');
  }

  if (user.passwordHash) {
    if (!password) {
      throw new ValidationError('Enter your password to delete your account');
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      // 400, not 401: a mistyped password must not end the user's session
      throw new ValidationError('Incorrect password');
    }
  }

  const activeRun = await models.JobRun.findOne({ userId: user._id, status: 'running' });
  if (activeRun) {
    throw new ConflictError('A scrape run is still in progress. Wait for it to finish, then try again.');
  }

  // Stop any scheduled runs before the jobs disappear
  const scheduled = (await models.Job.find?.({ userId: user._id, schedule: { $ne: null } }, '_id')) || [];
  await Promise.all(scheduled.map((j) => removeSchedule(j._id)));

  const [results, runs, jobs] = await Promise.all([
    models.Result.deleteMany({ userId: user._id }),
    models.JobRun.deleteMany({ userId: user._id }),
    models.Job.deleteMany({ userId: user._id }),
    models.ApiKey ? models.ApiKey.deleteMany({ userId: user._id }) : Promise.resolve(),
  ]);
  await models.User.deleteOne({ _id: user._id });

  return {
    deleted: {
      jobs: jobs?.deletedCount ?? 0,
      runs: runs?.deletedCount ?? 0,
      results: results?.deletedCount ?? 0,
    },
  };
}
