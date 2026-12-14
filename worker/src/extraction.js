import { NoDataExtractedError } from '@scraper/shared';

const MAX_ITEMS_PER_PAGE = parseInt(process.env.MAX_ITEMS_PER_PAGE || '1000', 10);

/**
 * Finds the first element for a selector. With a scope (an item container), the
 * search runs inside that container, and an empty CSS part (e.g. "@href") means
 * the container itself.
 */
function findFirst($, cssSelector, scope) {
  if (!scope) return cssSelector ? $(cssSelector).first() : $([]);
  if (!cssSelector) return scope;
  return scope.find(cssSelector).first();
}

/**
 * Reads one field. "css" returns trimmed text, "css@attr" returns an attribute.
 * Returns null when nothing matches or the value is empty.
 */
export function extractWithCheerio($, rawSelector, scope = null) {
  if (!rawSelector || typeof rawSelector !== 'string') return null;
  const trimmed = rawSelector.trim();
  if (!trimmed) return null;

  if (trimmed.includes('@')) {
    const atIndex = trimmed.lastIndexOf('@');
    const cssSelector = trimmed.substring(0, atIndex).trim();
    const attrName = trimmed.substring(atIndex + 1).trim();
    const el = findFirst($, cssSelector, scope);
    if (el.length > 0) {
      const attrVal = el.attr(attrName);
      if (attrVal !== undefined && attrVal !== null) {
        const val = attrVal.trim();
        return val.length > 0 ? val : null;
      }
    }
  } else {
    const el = findFirst($, trimmed, scope);
    if (el.length > 0) {
      const textVal = el.text().replace(/\s+/g, ' ').trim();
      return textVal.length > 0 ? textVal : null;
    }
  }
  return null;
}

/**
 * Parses a human-formatted number such as "£1,234.50", "1.234,50 €" or "-12%".
 * Returns null when no number can be read.
 */
export function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const match = raw.replace(/\s/g, '').match(/-?[\d.,]*\d/);
  if (!match) return null;
  let s = match[0];
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // Whichever separator comes last is the decimal point
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma > -1) {
    // "12,50" is a decimal; "1,234" or "1,234,567" are thousands
    const decimals = s.length - lastComma - 1;
    s = decimals === 3 || (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, ''); // "1.234.567"
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converts an extracted string to the field's type. Values that cannot be
 * converted are kept as the original text rather than lost.
 */
export function normalizeValue(value, type = 'text', baseUrl = null) {
  if (value === null || value === undefined) return null;
  switch (type) {
    case 'number': {
      const n = parseNumber(value);
      return n === null ? value : n;
    }
    case 'url': {
      try {
        const u = new URL(String(value), baseUrl || undefined);
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : value;
      } catch {
        return value;
      }
    }
    case 'date': {
      const t = Date.parse(String(value));
      return Number.isNaN(t) ? value : new Date(t).toISOString();
    }
    case 'text':
    default:
      return value;
  }
}

/** Applies field types to every value in a record (in place copy). */
export function applyFieldTypes(data, fieldTypes, baseUrl) {
  if (!fieldTypes) return data;
  const types = fieldTypes instanceof Map ? Object.fromEntries(fieldTypes) : fieldTypes;
  const out = { ...data };
  for (const [field, type] of Object.entries(types)) {
    if (field in out) out[field] = normalizeValue(out[field], type, baseUrl);
  }
  return out;
}

export function toEntries(selectors) {
  return selectors instanceof Map
    ? Array.from(selectors.entries())
    : typeof selectors?.toJSON === 'function'
    ? Object.entries(selectors.toJSON())
    : Object.entries(selectors || {});
}

/**
 * Extracts one record per element matching itemSelector, evaluating each field
 * selector inside that element. Items where every field is empty are dropped.
 */
export function extractItems($, itemSelector, selectorEntries, { limit = MAX_ITEMS_PER_PAGE, keepEmpty = false } = {}) {
  let containers;
  try {
    containers = $(itemSelector);
  } catch (err) {
    throw new NoDataExtractedError(`Invalid item selector: ${err.message}`);
  }

  const items = [];
  containers.slice(0, limit).each((index, el) => {
    const scope = $(el);
    const data = {};
    const extractedBy = {};
    for (const [field, rawSelector] of selectorEntries) {
      let val = null;
      try {
        val = extractWithCheerio($, rawSelector, scope);
      } catch {
        val = null; // an invalid field selector leaves that field empty
      }
      data[field] = val;
      if (val !== null) extractedBy[field] = 'selector';
    }
    if (keepEmpty || Object.values(data).some((v) => v !== null)) {
      items.push({ data, extractedBy, itemIndex: index });
    }
  });
  return items;
}
