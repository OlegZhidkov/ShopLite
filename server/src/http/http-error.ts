/** An expected API error, returned to the client as the standard error structure. */
export class HttpError extends Error {
  override name = 'HttpError';
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const notFound = (message = 'Resource not found.'): HttpError => new HttpError(404, 'NOT_FOUND', message);

export const validationError = (message: string): HttpError => new HttpError(400, 'VALIDATION_ERROR', message);

export const unauthenticated = (message = 'Authentication required.'): HttpError =>
  new HttpError(401, 'UNAUTHENTICATED', message);

export const conflict = (code: string, message: string): HttpError => new HttpError(409, code, message);
