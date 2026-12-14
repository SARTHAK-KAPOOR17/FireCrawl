import { normalizeError } from '@scraper/shared';

/**
 * Validates request input with Zod.
 * - validate(schema) validates req.body.
 * - validate({ body, query, params }) validates each part that has a schema.
 * Use the object form for GET routes so query strings are actually checked.
 */
export const validate = (schema) => (req, res, next) => {
  try {
    const isPartMap = Boolean(schema?.body || schema?.query || schema?.params);
    if (isPartMap) {
      if (schema.body) req.body = schema.body.parse(req.body ?? {});
      if (schema.query) req.query = schema.query.parse(req.query ?? {});
      if (schema.params) req.params = schema.params.parse(req.params ?? {});
    } else {
      req.body = schema.parse(req.body);
    }
    next();
  } catch (error) {
    next(normalizeError(error));
  }
};
