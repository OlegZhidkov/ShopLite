import express from 'express';
import type { z } from 'zod';
import { notFound, validationError } from './http-error.ts';

/**
 * JSON body parser. Mounted per route, after authentication, and only on
 * endpoints that take a body (Build Specification §4.1).
 */
export const jsonBody = express.json({ limit: '16kb' });

/** Validates a value with Zod; the first issue becomes a 400 VALIDATION_ERROR. */
export function parseWith<S extends z.ZodType>(schema: S, value: unknown, subject = 'Request body'): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  const issue = result.error.issues[0];
  const field = issue === undefined || issue.path.length === 0 ? subject : issue.path.join('.');
  throw validationError(`${field}: ${issue?.message ?? 'Invalid input'}`);
}

const POSITIVE_INTEGER = /^[1-9]\d{0,15}$/;

/** Parses a path ID. Anything that is not a positive integer is 404, like a missing ID. */
export function parsePathId(value: unknown): number {
  if (typeof value === 'string' && POSITIVE_INTEGER.test(value)) {
    const id = Number(value);
    if (Number.isSafeInteger(id)) {
      return id;
    }
  }
  throw notFound();
}
