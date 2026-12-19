import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { getCandidateHistory } from '../_shared/queries';
import { logError } from '../_shared/log';

export const historyRoutes = new Hono<WorkerHonoEnv>();

/**
 * GET /api/v1/history
 * Returns past mock interview evaluations where the signed-in user is the candidate.
 * Strictly scoped to the authenticated user's email (even for INTERVIEWER/ADMIN roles).
 * Staff cross-candidate evaluations belong on GET /api/v1/evaluations.
 */
historyRoutes.use('*', requireAuth);

historyRoutes.get('/', async (c) => {
  const { token, user } = c.get('auth');

  // Fail closed if verified user has no usable email
  const email = user.email?.trim().toLowerCase();
  if (!email) {
    return c.json({ error: 'Authenticated user email is required' }, 403);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_history',
      getCandidateHistory(config, { token, email }),
      'Candidate history query'
    );

    if (!res.ok) {
      return c.json({ error: 'Failed to load interview history' }, 502);
    }

    const evaluations = Array.isArray(res.data) ? res.data : [];
    c.header('Cache-Control', 'private, no-store');
    return c.json({ evaluations });
  } catch (err) {
    logError('history.list', err, c);
    return c.json({ error: 'Failed to load interview history' }, 500);
  }
});