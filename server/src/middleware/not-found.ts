import type { RequestHandler } from 'express';
import { apiErrorBody } from '../http/api-error.ts';

/** Any route that is not explicitly registered returns a generic 404. Never cached. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json(apiErrorBody('NOT_FOUND', 'Resource not found.'));
};
