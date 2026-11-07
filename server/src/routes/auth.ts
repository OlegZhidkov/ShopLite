import { Router, type RequestHandler } from 'express';
import type { AuthController } from '../controllers/auth-controller.ts';
import { jsonBody } from '../http/validation.ts';

export function authRouter(controller: AuthController, auth: RequestHandler): Router {
  const router = Router();
  router.post('/auth/register', jsonBody, controller.register);
  router.post('/auth/login', jsonBody, controller.login);
  router.post('/auth/logout', auth, controller.logout);
  router.get('/auth/me', auth, controller.me);
  return router;
}
