import { Hono } from 'hono';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';

export const authRoutes = new Hono<WorkerHonoEnv>();

authRoutes.use('*', requireAuth);

/**
 * GET /api/v1/auth/profile
 * Returns the authenticated user's identity, profile row, and role capabilities.
 */
authRoutes.get('/profile', (c) => {
  const { user, profile, capabilities } = c.get('auth');
  c.header('Cache-Control', 'no-store');
  return c.json({
    user,
    profile,
    capabilities,
  });
});
