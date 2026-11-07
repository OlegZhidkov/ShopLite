import type { ErrorRequestHandler } from 'express';
import { apiErrorBody } from '../http/api-error.ts';

/** body-parser errors carry a `type` string such as 'entity.parse.failed'. */
function hasErrorType(err: unknown, type: string): boolean {
  return typeof err === 'object' && err !== null && 'type' in err && err.type === type;
}

function isBodyParseError(err: unknown): boolean {
  return hasErrorType(err, 'entity.parse.failed');
}

function isBodyTooLargeError(err: unknown): boolean {
  return hasErrorType(err, 'entity.too.large');
}

/**
 * Final error handler. Clients receive only the standard error structure;
 * stack traces and internal paths are logged server-side, never returned.
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (isBodyParseError(err)) {
    res.status(400).json(apiErrorBody('VALIDATION_ERROR', 'Request body is not valid JSON.'));
    return;
  }

  if (isBodyTooLargeError(err)) {
    res.status(400).json(apiErrorBody('VALIDATION_ERROR', 'Request body is too large.'));
    return;
  }

  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json(apiErrorBody('INTERNAL_ERROR', 'An unexpected error occurred.'));
};
