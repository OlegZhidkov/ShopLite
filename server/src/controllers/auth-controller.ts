import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { unauthenticated } from '../http/http-error.ts';
import { presentCustomer } from '../http/presenters.ts';
import { clearSessionCookie, readSessionToken, setSessionCookie } from '../http/session-cookie.ts';
import { parseWith } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import type { CustomerRepository } from '../repositories/customer-repository.ts';
import type { AuthService } from '../services/auth-service.ts';
import type { SessionService } from '../services/session-service.ts';

/*
 * Messages are shown to customers as "field: message" (§4.1), so they are
 * written for people. The rules live only here; the client never repeats them.
 */
const INVALID_EMAIL = 'Enter a valid email address.';

const email = z
  .string({ error: INVALID_EMAIL })
  .trim()
  .max(254, { error: 'Email must be at most 254 characters.' })
  .pipe(z.email({ error: INVALID_EMAIL }));

function name(label: string) {
  return z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, { error: `${label} is required.` })
    .max(50, { error: `${label} must be at most 50 characters.` });
}

const NEW_PASSWORD = 'Password must be at least 8 characters.';

const registerSchema = z.strictObject({
  firstName: name('First name'),
  lastName: name('Last name'),
  email,
  password: z.string({ error: NEW_PASSWORD }).min(8, { error: NEW_PASSWORD }),
});

const loginSchema = z.strictObject({
  email,
  password: z.string({ error: 'Password is required.' }).min(1, { error: 'Password is required.' }),
});

export interface AuthControllerDeps {
  readonly auth: AuthService;
  readonly sessions: SessionService;
  readonly customers: CustomerRepository;
  readonly cookieSecure: boolean;
}

export interface AuthController {
  register: RequestHandler;
  login: RequestHandler;
  logout: RequestHandler;
  me: RequestHandler;
}

export function authController({ auth, sessions, customers, cookieSecure }: AuthControllerDeps): AuthController {
  /** Replaces any session the request carries with a new one (§3.1). */
  const startSession = (req: Request, res: Response, customerId: number): void => {
    sessions.destroy(readSessionToken(req));
    setSessionCookie(res, sessions.create(customerId), cookieSecure);
  };

  return {
    register: async (req, res) => {
      const input = parseWith(registerSchema, req.body);
      const customer = await auth.register(input);
      startSession(req, res, customer.id);
      res.status(201).json({ customer: presentCustomer(customer) });
    },

    login: async (req, res) => {
      const input = parseWith(loginSchema, req.body);
      const customer = await auth.login(input.email, input.password);
      startSession(req, res, customer.id);
      res.status(200).json({ customer: presentCustomer(customer) });
    },

    logout: (req, res) => {
      sessions.destroy(readSessionToken(req));
      clearSessionCookie(res, cookieSecure);
      res.status(204).end();
    },

    me: (_req, res) => {
      const customer = customers.findById(currentCustomerId(res));
      if (customer === undefined) {
        throw unauthenticated();
      }
      res.status(200).json({ customer: presentCustomer(customer) });
    },
  };
}
