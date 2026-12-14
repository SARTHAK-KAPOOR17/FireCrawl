import { z } from 'zod';
import { getUnsafeUrlReason, FIELD_TYPES, MAX_CRAWL_PAGES, DEFAULT_CRAWL_PAGES } from '@scraper/shared';
import { getScheduleError } from './jobs.scheduler.js';

const MAX_SEARCH_LENGTH = 200;

const jobFields = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  urls: z
    .array(
      z
        .string()
        .trim()
        .url('Must be a valid URL')
        .refine(
          (url) => url.startsWith('http://') || url.startsWith('https://'),
          'URL must start with http:// or https://'
        )
        // Early SSRF rejection of literal internal targets; the worker re-checks after DNS
        .superRefine((url, ctx) => {
          const reason = getUnsafeUrlReason(url);
          if (reason) ctx.addIssue({ code: 'custom', message: reason });
        })
    )
    .min(1, 'Must provide at least 1 URL')
    .max(500, 'Cannot provide more than 500 URLs'),
  // May be empty only for Markdown-only jobs (checked in checkOutput)
  // Bounded so a huge or deeply nested selector can't exhaust the parser
  selectors: z
    .record(z.string().trim().min(1).max(100, 'Field names are limited to 100 characters'), z.string().min(1).max(500, 'Selectors are limited to 500 characters'))
    .refine((s) => Object.keys(s).length <= 50, 'A job can have at most 50 fields'),
  outputFormat: z.enum(['fields', 'markdown', 'both']).optional(),
  crawl: z
    .object({
      enabled: z.boolean().default(false),
      nextPageSelector: z.string().trim().max(500).nullable().optional().transform((v) => (v ? v : null)),
      linkSelector: z.string().trim().max(500).nullable().optional().transform((v) => (v ? v : null)),
      sitemap: z.boolean().default(false),
      maxPages: z.number().int().min(1).max(MAX_CRAWL_PAGES).default(DEFAULT_CRAWL_PAGES),
    })
    .refine(
      (c) => !c.enabled || c.sitemap || c.nextPageSelector || c.linkSelector,
      'Set a next-page selector, a link selector, or use sitemaps to crawl'
    )
    .nullable()
    .optional(),
  webhookUrl: z
    .string()
    .trim()
    .max(2048)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
    .superRefine((url, ctx) => {
      if (!url) return;
      const reason = getUnsafeUrlReason(url);
      if (reason) ctx.addIssue({ code: 'custom', message: `Webhook URL: ${reason}` });
    }),
  useProxy: z.boolean().optional(),
  waitForSelector: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  fieldTypes: z.record(z.string().min(1), z.enum(FIELD_TYPES)).optional(),
  itemSelector: z
    .string()
    .trim()
    .max(500, 'Item selector is too long')
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  mode: z.enum(['static', 'dynamic']).default('static'),
  schedule: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  scheduleTimezone: z
    .string()
    .trim()
    .max(64)
    .optional()
    .refine((tz) => {
      if (!tz) return true;
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Unknown timezone'),
  aiFallback: z.boolean().default(false).optional(),
  runNow: z.boolean().default(true).optional(),
  forceRefresh: z.boolean().default(false).optional(),
});

function checkSchedule(obj, ctx) {
  if (!obj.schedule) return;
  const msg = getScheduleError(obj.schedule, obj.scheduleTimezone || 'UTC');
  if (msg) ctx.addIssue({ code: 'custom', path: ['schedule'], message: msg });
}

/** Rules that involve several fields; also re-checked on the saved job after a partial update. */
export function getOutputProblems({ selectors, outputFormat = 'fields', itemSelector }) {
  const problems = [];
  if (outputFormat !== 'markdown' && selectors && Object.keys(selectors).length === 0) {
    problems.push({ path: ['selectors'], message: 'Selectors must contain at least 1 field' });
  }
  if (outputFormat !== 'fields' && itemSelector) {
    problems.push({
      path: ['outputFormat'],
      message: 'Markdown output covers whole pages; remove the item selector or choose "Fields only"',
    });
  }
  return problems;
}

function checkOutput(obj, ctx) {
  for (const p of getOutputProblems(obj)) ctx.addIssue({ code: 'custom', ...p });
}

export const createJobSchema = jobFields.superRefine(checkSchedule).superRefine(checkOutput);

// Removes a field's default so an edit never fills in fields the client didn't send
// (Zod 4 applies defaults even inside .partial()/.optional()).
const withoutDefault = (schema) => {
  if (schema instanceof z.ZodDefault) return schema.unwrap();
  if (schema instanceof z.ZodOptional && schema.unwrap() instanceof z.ZodDefault) return schema.unwrap().unwrap().optional();
  return schema;
};

// Editing a job: any subset of the creation fields (run flags excluded)
const editableFields = jobFields.omit({ runNow: true, forceRefresh: true });
export const updateJobSchema = z
  .object(Object.fromEntries(Object.entries(editableFields.shape).map(([key, s]) => [key, withoutDefault(s)])))
  .partial()
  .refine((obj) => Object.keys(obj).length > 0, 'Provide at least one field to update')
  .superRefine(checkSchedule);

// Preview: one URL, the extraction rules, and optionally how to fetch it
export const previewSchema = jobFields
  .pick({ selectors: true, itemSelector: true, fieldTypes: true, mode: true, waitForSelector: true, useProxy: true })
  .extend({ url: jobFields.shape.urls.element })
  .refine((o) => Object.keys(o.selectors).length >= 1, {
    path: ['selectors'],
    message: 'Add at least one field to preview',
  });

export const runJobSchema = z.object({
  forceRefresh: z.boolean().default(false).optional(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(10).optional(),
});

export const resultsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
  search: z.string().trim().max(MAX_SEARCH_LENGTH).optional(),
  sort: z.enum(['asc', 'desc']).default('desc').optional(),
});

export const exportQuerySchema = z.object({
  format: z.enum(['json', 'csv', 'markdown']).default('json').optional(),
  search: z.string().trim().max(MAX_SEARCH_LENGTH).optional(),
});

export const applySuggestionsSchema = z.object({
  fields: z.array(z.string().min(1)).min(1, 'Must provide at least 1 field to apply'),
});
