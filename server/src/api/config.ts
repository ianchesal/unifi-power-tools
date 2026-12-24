import { Router } from 'express';

// Startup config problems that didn't stop the service (deprecated variables,
// an unencrypted AI key), for the Admin page. The texts never carry a secret.
export function createConfigRouter(warnings: readonly string[]): Router {
  const router = Router();
  router.get('/config/warnings', (_req, res) => {
    res.json({ warnings });
  });
  return router;
}
