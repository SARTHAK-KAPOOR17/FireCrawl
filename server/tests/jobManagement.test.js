import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { Job, JobRun, Result } from '@scraper/shared';
import { updateJob, cancelJobRun } from '../src/modules/jobs/jobs.service.js';
import { updateJobSchema } from '../src/modules/jobs/jobs.validation.js';
import { processScrapeJob } from '../../worker/src/processor.js';

const userId = '507f1f77bcf86cd799439011';
const jobId = '507f1f77bcf86cd799439022';

function makeJobDoc(overrides = {}) {
  const doc = new Job({
    _id: jobId,
    userId,
    name: 'Old name',
    urls: ['https://example.com/a'],
    selectors: { title: 'h1', price: '.price' },
    status: 'completed',
    suggestedSelectors: { price: { selector: '.p' }, title: { selector: '.t' } },
    ...overrides,
  });
  doc.save = jest.fn(async () => doc);
  return doc;
}

describe('Editing a job (PATCH /jobs/:id)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('updates only the fields provided and drops suggestions for removed fields', async () => {
    const doc = makeJobDoc();
    jest.spyOn(Job, 'findOne').mockResolvedValue(doc);

    const data = updateJobSchema.parse({ name: 'New name', selectors: { title: 'h2' } });
    const job = await updateJob({ jobId, userId, data });

    expect(job.name).toBe('New name');
    expect(job.selectors.get('title')).toBe('h2');
    expect(job.selectors.has('price')).toBe(false);
    expect(job.urls).toEqual(['https://example.com/a']); // untouched
    expect(job.suggestedSelectors.has('price')).toBe(false);
    expect(job.suggestedSelectors.has('title')).toBe(true);
    expect(doc.save).toHaveBeenCalled();
  });

  it('does not inject defaults for omitted fields', () => {
    expect(updateJobSchema.parse({ name: 'x' })).toEqual({ name: 'x' });
  });

  it('rejects an empty update and unsafe URLs', () => {
    expect(updateJobSchema.safeParse({}).success).toBe(false);
    expect(updateJobSchema.safeParse({ urls: ['http://127.0.0.1/'] }).success).toBe(false);
  });

  it('refuses to edit while a run is active', async () => {
    jest.spyOn(Job, 'findOne').mockResolvedValue(makeJobDoc({ status: 'running' }));
    await expect(updateJob({ jobId, userId, data: { name: 'x' } })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('returns 404 for another user’s job', async () => {
    jest.spyOn(Job, 'findOne').mockResolvedValue(null);
    await expect(updateJob({ jobId, userId, data: { name: 'x' } })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('Cancelling a run (POST /jobs/:id/runs/cancel)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('marks the run and job cancelled, removes only this run’s queued pages, and notifies clients', async () => {
    const doc = makeJobDoc({ status: 'running' });
    jest.spyOn(Job, 'findOne').mockResolvedValue(doc);
    const run = new JobRun({ _id: '507f1f77bcf86cd799439033', jobId, userId, totalUrls: 5, status: 'cancelled', startedAt: new Date(Date.now() - 1000) });
    run.save = jest.fn(async () => run);
    const findOneAndUpdate = jest.spyOn(JobRun, 'findOneAndUpdate').mockResolvedValue(run);

    const mine = { data: { runId: run._id.toString() }, remove: jest.fn() };
    const other = { data: { runId: 'someone-else' }, remove: jest.fn() };
    const queue = { getJobs: jest.fn(async () => [mine, other]) };
    const publish = jest.fn();

    const out = await cancelJobRun({ jobId, userId, queue, publish });

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'running' }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'cancelled' }) }),
      expect.anything()
    );
    expect(doc.status).toBe('cancelled');
    expect(out.removed).toBe(1);
    expect(mine.remove).toHaveBeenCalled();
    expect(other.remove).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ userId }));
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('returns 409 when nothing is running', async () => {
    jest.spyOn(Job, 'findOne').mockResolvedValue(makeJobDoc());
    jest.spyOn(JobRun, 'findOneAndUpdate').mockResolvedValue(null);
    await expect(
      cancelJobRun({ jobId, userId, queue: { getJobs: jest.fn() }, publish: jest.fn() })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('worker skips pages of a cancelled run without fetching or writing', async () => {
    const resultWriter = { add: jest.fn() };
    const checkRobotsFn = jest.fn();
    const recordOutcomeFn = jest.fn();
    const out = await processScrapeJob(
      { data: { jobId, runId: 'r1', userId, url: 'https://example.com/a', selectors: { t: 'h1' } }, attemptsMade: 0 },
      {
        redis: { get: jest.fn() },
        resultWriter,
        checkRobotsFn,
        rateLimiterFn: jest.fn(),
        recordOutcomeFn,
        models: {
          Job: { findOneAndUpdate: jest.fn() },
          JobRun: { findById: jest.fn(async () => ({ status: 'cancelled' })) },
          Result,
        },
      }
    );
    expect(out.skipReason).toBe('cancelled');
    expect(checkRobotsFn).not.toHaveBeenCalled();
    expect(resultWriter.add).not.toHaveBeenCalled();
    expect(recordOutcomeFn).not.toHaveBeenCalled();
  });
});
