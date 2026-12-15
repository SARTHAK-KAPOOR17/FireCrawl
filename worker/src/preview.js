import * as cheerio from 'cheerio';
import { fetchHtml } from './services/pageFetcher.js';
import { extractWithCheerio, extractItems, applyFieldTypes, toEntries } from './extraction.js';
import { classifyError } from './exceptions/classifyError.js';

export const PREVIEW_ITEM_LIMIT = 20;

/**
 * Runs a job's selectors against one URL and returns what would be extracted,
 * without storing anything. Goes through the same cache, robots.txt, rate-limit
 * and SSRF protections as a real run.
 *
 * Never throws: failures come back as { ok: false, error } so the API can show them.
 */
export async function runPreview(
  { url, selectors, itemSelector = null, fieldTypes = null, fetchOptions = {} },
  { redis, fetchHtmlFn = fetchHtml } = {}
) {
  try {
    const fetched = await fetchHtmlFn({ url, redis, ...fetchOptions });
    const $ = cheerio.load(fetched.html);
    const entries = toEntries(selectors);
    const finalUrl = fetched.finalUrl || url;

    let records;
    let totalMatched;
    if (itemSelector) {
      const all = extractItems($, itemSelector, entries);
      totalMatched = all.length;
      records = all.slice(0, PREVIEW_ITEM_LIMIT).map((i) => applyFieldTypes(i.data, fieldTypes, finalUrl));
    } else {
      const data = {};
      for (const [field, sel] of entries) {
        try {
          data[field] = extractWithCheerio($, sel);
        } catch {
          data[field] = null;
        }
      }
      records = [applyFieldTypes(data, fieldTypes, finalUrl)];
      totalMatched = Object.values(data).some((v) => v !== null) ? 1 : 0;
    }

    // Per-field hit counts tell the user which selectors match nothing
    const fieldHits = {};
    for (const [field] of entries) {
      fieldHits[field] = records.filter((r) => r[field] !== null && r[field] !== undefined).length;
    }

    return { ok: true, url: finalUrl, cacheHit: fetched.cacheHit, totalMatched, records, fieldHits };
  } catch (rawErr) {
    const err = classifyError(rawErr);
    return { ok: false, error: { code: err.code, message: err.message } };
  }
}
