import type { CookieOptions, Request, Response } from 'express';

export const SESSION_COOKIE_NAME = 'shoplite_session';

/** HTTP-only, SameSite=Lax, Path=/, no Max-Age/Expires (Build Specification §3.1). */
function cookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/' };
}

/** Reads the session token from the Cookie header; empty string if absent. */
export function readSessionToken(req: Request): string {
  const header = req.headers.cookie;
  if (header === undefined) {
    return '';
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator !== -1 && part.slice(0, separator).trim() === SESSION_COOKIE_NAME) {
      return part.slice(separator + 1).trim();
    }
  }
  return '';
}

export function setSessionCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(SESSION_COOKIE_NAME, token, cookieOptions(secure));
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE_NAME, cookieOptions(secure));
}
