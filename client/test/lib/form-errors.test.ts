import { describe, expect, it } from 'vitest';
import { ApiError, GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../src/api/client.ts';
import { formErrorFrom } from '../../src/lib/form-errors.ts';

const FIELDS = ['firstName', 'lastName', 'email', 'password'] as const;

describe('formErrorFrom', () => {
  it.each([
    ['email: Enter a valid email address.', 'email', 'Enter a valid email address.'],
    ['firstName: First name is required.', 'firstName', 'First name is required.'],
    ['password: Password must be at least 8 characters.', 'password', 'Password must be at least 8 characters.'],
  ])('attaches %j to its field without the prefix', (message, field, text) => {
    expect(formErrorFrom(new ApiError(400, 'VALIDATION_ERROR', message), FIELDS)).toEqual({ field, message: text });
  });

  it('keeps a validation message for an unknown field at form level, unchanged', () => {
    const message = 'Request body: Unrecognized key: "isAdmin"';
    expect(formErrorFrom(new ApiError(400, 'VALIDATION_ERROR', message), FIELDS)).toEqual({ field: null, message });
  });

  it('only splits validation errors, not other messages containing a colon', () => {
    const err = new ApiError(409, 'CHECKOUT_IN_PROGRESS', 'email: something');
    expect(formErrorFrom(err, FIELDS)).toEqual({ field: null, message: 'email: something' });
  });

  it('attaches EMAIL_ALREADY_REGISTERED to the email field', () => {
    const err = new ApiError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email address already exists.');
    expect(formErrorFrom(err, FIELDS)).toEqual({ field: 'email', message: 'An account with this email address already exists.' });
  });

  it('does not attach EMAIL_ALREADY_REGISTERED when the form has no email field', () => {
    const err = new ApiError(409, 'EMAIL_ALREADY_REGISTERED', 'Taken.');
    expect(formErrorFrom(err, ['password'] as const)).toEqual({ field: null, message: 'Taken.' });
  });

  it.each([
    [new ApiError(401, 'UNAUTHENTICATED', 'Invalid email or password.'), 'Invalid email or password.'],
    [new ApiError(500, 'INTERNAL_ERROR', GENERIC_ERROR_MESSAGE), GENERIC_ERROR_MESSAGE],
    [new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE), NETWORK_ERROR_MESSAGE],
    [new Error('internal detail'), GENERIC_ERROR_MESSAGE],
  ])('other errors are form-level: %s', (err, message) => {
    expect(formErrorFrom(err, FIELDS)).toEqual({ field: null, message });
  });
});
