import { Router } from 'express';
import { authenticateSessionOrApiKey } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../exceptions/asyncHandler.js';
import {
  createJobSchema,
  runJobSchema,
  paginationQuerySchema,
  resultsQuerySchema,
  exportQuerySchema,
  applySuggestionsSchema,
  updateJobSchema,
  previewSchema,
} from './jobs.validation.js';
import {
  createJob,
  runJob,
  getJobs,
  getJobById,
  deleteJob,
  getJobRuns,
  getLatestRun,
  getJobResults,
  exportJobResults,
  getJobSuggestions,
  applyJobSuggestions,
  deleteJobSuggestions,
  updateJob,
  cancelRun,
  preview,
  getJobResult,
  getWebhook,
  rotateWebhook,
  testWebhook,
  getRunChanges,
} from './jobs.controller.js';

const router = Router();

// Protect all job endpoints with auth middleware
router.use(authenticateSessionOrApiKey);

// Job routes with asyncHandler
router.post('/', validate(createJobSchema), asyncHandler(createJob));
// Must come before '/:id' routes
router.post('/preview', validate(previewSchema), asyncHandler(preview));
router.get('/', validate({ query: paginationQuerySchema }), asyncHandler(getJobs));
router.get('/:id/suggestions', asyncHandler(getJobSuggestions));
router.post('/:id/suggestions/apply', validate(applySuggestionsSchema), asyncHandler(applyJobSuggestions));
router.delete('/:id/suggestions', asyncHandler(deleteJobSuggestions));
router.get('/:id/runs/latest', asyncHandler(getLatestRun));
router.get('/:id/runs', asyncHandler(getJobRuns));
router.get('/:id/runs/:runId/changes', asyncHandler(getRunChanges));
router.get('/:id/webhook', asyncHandler(getWebhook));
router.post('/:id/webhook/rotate', asyncHandler(rotateWebhook));
router.post('/:id/webhook/test', asyncHandler(testWebhook));
router.get('/:id/results/export', validate({ query: exportQuerySchema }), asyncHandler(exportJobResults));
router.get('/:id/results', validate({ query: resultsQuerySchema }), asyncHandler(getJobResults));
router.get('/:id/results/:resultId', asyncHandler(getJobResult));
router.post('/:id/run', validate(runJobSchema), asyncHandler(runJob));
router.post('/:id/runs/cancel', asyncHandler(cancelRun));
router.patch('/:id', validate(updateJobSchema), asyncHandler(updateJob));
router.get('/:id', asyncHandler(getJobById));
router.delete('/:id', asyncHandler(deleteJob));

export default router;
