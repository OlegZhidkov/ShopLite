import { ApiError, errorMessage } from '../api/client.ts';

/**
 * Maps an API error to a form error (Build Specification §4.1: a validation
 * message names the first invalid field as "field: message"). The client
 * adds no rules of its own; it only decides where the server's message goes.
 */
export interface FormError<F extends string> {
  /** The field the message belongs to, or null for a form-level message. */
  readonly field: F | null;
  readonly message: string;
}

const FIELD_MESSAGE = /^([A-Za-z][A-Za-z0-9]*): (.+)$/s;

export function formErrorFrom<F extends string>(err: unknown, fields: readonly F[]): FormError<F> {
  const isField = (name: string): name is F => (fields as readonly string[]).includes(name);

  if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
    const match = FIELD_MESSAGE.exec(err.message);
    const field = match?.[1];
    const text = match?.[2];
    if (field !== undefined && text !== undefined && isField(field)) {
      return { field, message: text };
    }
  }
  const emailField = fields.find((field) => field === 'email');
  if (err instanceof ApiError && err.code === 'EMAIL_ALREADY_REGISTERED' && emailField !== undefined) {
    return { field: emailField, message: err.message };
  }
  return { field: null, message: errorMessage(err) };
}
