import { describe, it, expect, jest } from '@jest/globals';
import { ConflictError, NotFoundError } from '@scraper/shared';
import {
  getScheduleError,
  getNextRunAt,
  syncJobSchedule,
  handleScheduledRun,
  MIN_SCHEDULE_INTERVAL_MINUTES,
} from '../src/modules/jobs/jobs.scheduler.js';
import { createJobSchema, updateJobSchema } from '../src/modules/jobs/jobs.validation.js';

describe('Schedule validation', () => {
  it('accepts normal schedules', () => {
    expect(getScheduleError('0 9 * * 1')).toBeNull();
    expect(getScheduleError('*/30 * * * *')).toBeNull();
    expect(getScheduleError('0 6 * * *', 'Asia/Kolkata')).toBeNull();
  });

  it('rejects malformed expressions', () => {
    expect(getScheduleError('every day')).toMatch(/5-part/);
    expect(getScheduleError('0 9 * *')).toMatch(/5-part/);
    expect(getScheduleError('99 9 * * *')).toMatch(/Invalid/);
  });

  it(`rejects runs closer than ${MIN_SCHEDULE_INTERVAL_MINUTES} minutes apart`, () => {
    expect(getScheduleError('* * * * *')).toMatch(/at least/);
    expect(getScheduleError('*/5 * * * *')).toMatch(/at least/);
  });

  it('computes the next run in the given timezone', () => {
    const next = getNextRunAt('0 9 * * *', 'UTC');
    expect(next).toBeInstanceOf(Date);
    expect(next.getUTCHours()).toBe(9);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(getNextRunAt(null)).toBeNull();
  });

  it('validates schedule and timezone in job schemas', () => {
    const base = { name: 'x', urls: ['https://example.com/'], selectors: { a: 'h1' } };
    expect(createJobSchema.safeParse({ ...base, schedule: '0 9 * * 1' }).success).toBe(true);
    expect(createJobSchema.safeParse({ ...base, schedule: '* * * * *' }).success).toBe(false);
    expect(createJobSchema.safeParse({ ...base, schedule: '0 9 * * 1', scheduleTimezone: 'Mars/Base' }).success).toBe(false);
    expect(updateJobSchema.safeParse({ schedule: null }).success).toBe(true);
    expect(updateJobSchema.safeParse({ schedule: 'nope' }).success).toBe(false);
  });
});

describe('Schedule sync', () => {
  const job = { _id: 'j1', userId: 'u1', schedule: '0 9 * * 1', scheduleTimezone: 'Europe/London' };

  it('registers a scheduler for a scheduled job', async () => {
    const queue = { upsertJobScheduler: jest.fn(), removeJobScheduler: jest.fn() };
    await syncJobSchedule(job, queue);
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'job:j1',
      { pattern: '0 9 * * 1', tz: 'Europe/London' },
      expect.objectContaining({ data: { jobId: 'j1', userId: 'u1' } })
    );
  });

  it('removes the scheduler when the schedule is cleared', async () => {
    const queue = { upsertJobScheduler: jest.fn(), removeJobScheduler: jest.fn() };
    await syncJobSchedule({ ...job, schedule: null }, queue);
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('job:j1');
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });
});

describe('Scheduled run handling', () => {
  it('starts a fresh run', async () => {
    const startRun = jest.fn(async () => ({}));
    await expect(handleScheduledRun({ jobId: 'j1', userId: 'u1' }, { startRun })).resolves.toBe('started');
    expect(startRun).toHaveBeenCalledWith({ jobId: 'j1', userId: 'u1', forceRefresh: true });
  });

  it('skips a tick while the previous run is still going', async () => {
    const startRun = jest.fn(async () => {
      throw new ConflictError('A run is already active for this job');
    });
    await expect(handleScheduledRun({ jobId: 'j1', userId: 'u1' }, { startRun })).resolves.toBe('skipped');
  });

  it('removes the schedule of a job that no longer exists', async () => {
    const startRun = jest.fn(async () => {
      throw new NotFoundError('Job not found');
    });
    const removeSchedule = jest.fn();
    await expect(handleScheduledRun({ jobId: 'gone', userId: 'u1' }, { startRun, removeSchedule })).resolves.toBe('removed');
    expect(removeSchedule).toHaveBeenCalledWith('gone');
  });
});
