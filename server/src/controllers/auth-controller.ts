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

const email = z.string().trim().max(254).pipe(z.email());

const registerSchema = z.strictObject({
  firstName: z.string().trim().min(1).max(50),
  lastName: z.string().trim().min(1).max(50),
  email,
  password: z.string().min(8),
});

const loginSchema = z.strictObject({
  email,
  password: z.string().min(1),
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
