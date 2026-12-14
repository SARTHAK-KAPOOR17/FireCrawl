import { NoDataExtractedError } from '@scraper/shared';
import { extractItems, extractWithCheerio } from './extraction.js';
import { verifySelector } from './services/aiFallbackService.js';
import { logger } from './utils/logger.js';

const MAX_ITEMS_PER_PAGE = parseInt(process.env.MAX_ITEMS_PER_PAGE || '1000', 10);

/**
 * Extracts a list of items and repairs fields that came back empty in every
 * item (usually a selector that no longer matches):
 *  1. selectors saved from earlier AI suggestions (item-relative), then
 *  2. one AI call on the first item's HTML; a selector the AI gives that checks
 *     out against that item is applied to all items.
 * At most one AI call is made per page.
 *
 * @param {object} args
 * @param {(req: { missingFields: string[], html: string }) => Promise<{ values?: object, suggestedSelectors?: object }>} [args.runAi]
 */
export async function extractListWithHealing({
  $,
  itemSelector,
  selectorEntries,
  suggestedSelectors = {},
  aiFallback = false,
  runAi = null,
  log = logger,
}) {
  let containers;
  try {
    containers = $(itemSelector).slice(0, MAX_ITEMS_PER_PAGE);
  } catch (err) {
    throw new NoDataExtractedError(`Invalid item selector: ${err.message}`);
  }
  if (containers.length === 0) {
    throw new NoDataExtractedError('No elements matched the item selector');
  }

  const items = extractItems($, itemSelector, selectorEntries, { keepEmpty: true });
  const fields = selectorEntries.map(([f]) => f);
  const brokenFields = () => fields.filter((f) => items.every((i) => i.data[f] === null));

  const fillField = (field, selector, source) => {
    let filled = 0;
    containers.each((idx, el) => {
      let val = null;
      try {
        val = extractWithCheerio($, selector, $(el));
      } catch (_) {}
      if (val !== null && items[idx]) {
        items[idx].data[field] = val;
        items[idx].extractedBy[field] = source;
        filled++;
      }
    });
    return filled;
  };

  // 1. Saved item-relative selectors
  for (const field of brokenFields()) {
    const sel = suggestedSelectors[field]?.selector;
    if (sel) fillField(field, sel, 'suggested');
  }

  // 2. One AI call for whatever is still missing
  const missing = brokenFields();
  if (missing.length > 0 && aiFallback && runAi) {
    const firstHtml = $.html(containers.first());
    try {
      const ai = (await runAi({ missingFields: missing, html: firstHtml })) || {};
      for (const field of missing) {
        const sel = ai.suggestedSelectors?.[field];
        const val = ai.values?.[field];
        if (sel && val != null && verifySelector(sel, val, firstHtml)) {
          fillField(field, sel, 'ai');
        } else if (val != null && items[0]) {
          // No usable selector: only the item the AI actually read gets the value
          items[0].data[field] = val;
          items[0].extractedBy[field] = 'ai';
        }
      }
    } catch (err) {
      log.warn({ err: err.message, code: err.code }, 'AI fallback for item list failed');
    }
  }

  const withData = items.filter((i) => Object.values(i.data).some((v) => v !== null));
  if (withData.length === 0) {
    throw new NoDataExtractedError('No items with data matched the item selector');
  }
  return withData;
}
