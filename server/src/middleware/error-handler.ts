import type { ErrorRequestHandler } from 'express';
import { apiErrorBody } from '../http/api-error.ts';
import { HttpError } from '../http/http-error.ts';
import type { Logger } from '../lib/logger.ts';

/** body-parser errors carry a `type` string such as 'entity.parse.failed'. */
function hasErrorType(err: unknown, type: string): boolean {
  return typeof err === 'object' && err !== null && 'type' in err && err.type === type;
}

/**
 * Final error handler. Clients receive only the standard error structure;
 * stack traces and internal paths are logged server-side, never returned.
 * Request bodies are never logged (they may contain passwords or card numbers).
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    // A static-file response may already have set a cacheable header.
    res.setHeader('Cache-Control', 'no-store');

    if (err instanceof HttpError) {
      res.status(err.status).json(apiErrorBody(err.code, err.message));
      return;
    }

    if (hasErrorType(err, 'entity.parse.failed')) {
      res.status(400).json(apiErrorBody('VALIDATION_ERROR', 'Request body is not valid JSON.'));
      return;
    }

    if (hasErrorType(err, 'entity.too.large')) {
      res.status(400).json(apiErrorBody('VALIDATION_ERROR', 'Request body is too large.'));
      return;
    }

    logger.error(`[error] ${req.method} ${req.path}`, err);
    res.status(500).json(apiErrorBody('INTERNAL_ERROR', 'An unexpected error occurred.'));
  };
}
