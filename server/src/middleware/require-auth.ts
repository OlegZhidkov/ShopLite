import type { RequestHandler, Response } from 'express';
import { unauthenticated } from '../http/http-error.ts';
import { clearSessionCookie, readSessionToken } from '../http/session-cookie.ts';
import type { SessionService } from '../services/session-service.ts';

/**
 * Rejects requests without a valid session with 401 UNAUTHENTICATED. Runs
 * before any body parsing or validation (Build Specification §4.1).
 */
export function requireAuth(sessions: SessionService, cookieSecure: boolean): RequestHandler {
  return (req, res, next) => {
    const token = readSessionToken(req);
    const customerId = sessions.authenticate(token);
    if (customerId === undefined) {
      if (token !== '') {
        clearSessionCookie(res, cookieSecure);
      }
      throw unauthenticated();
    }
    res.locals.customerId = customerId;
    next();
  };
}

/** The authenticated customer's ID. Only valid on routes behind requireAuth. */
export function currentCustomerId(res: Response): number {
  const id: unknown = res.locals.customerId;
  if (typeof id !== 'number') {
    throw new Error('currentCustomerId used on a route without requireAuth.');
  }
  return id;
}
