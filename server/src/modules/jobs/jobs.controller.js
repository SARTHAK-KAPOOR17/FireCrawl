import * as jobService from './jobs.service.js';
import { previewSelectors } from './jobs.preview.js';

export const createJob = async (req, res) => {
  const { job, run } = await jobService.createJob({
    userId: req.user._id,
    data: req.body,
  });
  return res.status(201).json({
    success: true,
    job,
    run,
  });
};

export const runJob = async (req, res) => {
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const { jobRun, job } = await jobService.startJobRun({
    jobId: req.params.id,
    userId: req.user._id,
    forceRefresh,
  });
  return res.status(200).json({
    success: true,
    run: jobRun,
    job,
  });
};

export const getJobs = async (req, res) => {
  const page = parseInt(req.query.page || '1', 10);
  const limit = Math.min(parseInt(req.query.limit || '10', 10), 100);

  const result = await jobService.getJobs({
    userId: req.user._id,
    page,
    limit,
  });

  return res.status(200).json({
    success: true,
    ...result,
  });
};

export const getJobById = async (req, res) => {
  const job = await jobService.getJobById({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    job: jobService.withNextRun(job),
  });
};

export const preview = async (req, res) => {
  const result = await previewSelectors({ userId: req.user._id, data: req.body });
  return res.status(200).json({ success: true, preview: result });
};

export const updateJob = async (req, res) => {
  const job = await jobService.updateJob({
    jobId: req.params.id,
    userId: req.user._id,
    data: req.body,
  });
  return res.status(200).json({ success: true, job: jobService.withNextRun(job) });
};

export const cancelRun = async (req, res) => {
  const { run, removed } = await jobService.cancelJobRun({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({ success: true, run, removedFromQueue: removed });
};

export const deleteJob = async (req, res) => {
  const result = await jobService.deleteJob({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    ...result,
  });
};

export const getJobRuns = async (req, res) => {
  const runs = await jobService.getJobRuns({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    runs,
  });
};

export const getLatestRun = async (req, res) => {
  const run = await jobService.getLatestJobRun({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    run,
  });
};

export const getJobResults = async (req, res) => {
  const page = parseInt(req.query.page || '1', 10);
  const limit = Math.min(parseInt(req.query.limit || '20', 10), 100);
  const search = req.query.search || '';
  const sort = req.query.sort === 'asc' ? 'asc' : 'desc';

  const result = await jobService.getJobResults({
    jobId: req.params.id,
    userId: req.user._id,
    page,
    limit,
    search,
    sort,
  });

  return res.status(200).json({
    success: true,
    ...result,
  });
};

export const exportJobResults = async (req, res) => {
  const format = ['csv', 'markdown'].includes(req.query.format) ? req.query.format : 'json';
  const search = req.query.search || '';

  await jobService.exportJobResults({
    jobId: req.params.id,
    userId: req.user._id,
    format,
    search,
    res,
  });
};

const owned = (req) => ({ jobId: req.params.id, userId: req.user._id });

export const getWebhook = async (req, res) =>
  res.status(200).json({ success: true, webhook: await jobService.getWebhookSettings(owned(req)) });

export const rotateWebhook = async (req, res) =>
  res.status(200).json({ success: true, webhook: await jobService.rotateWebhookSecret(owned(req)) });

export const testWebhook = async (req, res) =>
  res.status(202).json({ success: true, ...(await jobService.sendTestWebhook(owned(req))) });

export const getRunChanges = async (req, res) =>
  res.status(200).json({ success: true, ...(await jobService.getRunChanges({ ...owned(req), runId: req.params.runId })) });

export const getJobResult = async (req, res) => {
  const result = await jobService.getJobResult({
    jobId: req.params.id,
    userId: req.user._id,
    resultId: req.params.resultId,
  });
  return res.status(200).json({ success: true, result });
};

export const getJobSuggestions = async (req, res) => {
  const result = await jobService.getJobSuggestions({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    ...result,
  });
};

export const applyJobSuggestions = async (req, res) => {
  const result = await jobService.applyJobSuggestions({
    jobId: req.params.id,
    userId: req.user._id,
    fields: req.body.fields,
  });
  return res.status(200).json({
    success: true,
    ...result,
  });
};

export const deleteJobSuggestions = async (req, res) => {
  const result = await jobService.deleteJobSuggestions({
    jobId: req.params.id,
    userId: req.user._id,
  });
  return res.status(200).json({
    success: true,
    ...result,
  });
};
