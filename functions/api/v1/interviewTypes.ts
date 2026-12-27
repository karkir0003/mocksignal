import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { getInterviewTypes } from '../_shared/queries';
import { logError } from '../_shared/log';

export const interviewTypesRoutes = new Hono<WorkerHonoEnv>();

interviewTypesRoutes.use('*', requireAuth);

/**
 * GET /api/v1/interview-types
 * Lists active interview types. Any signed-in user can call this, because candidates pick from them when applying.
 */
interviewTypesRoutes.get('/', async (c) => {
  const { token } = c.get('auth');

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_interview_types',
      getInterviewTypes(config, { token }),
      'Active interview types query'
    );

    if (!res.ok) {
      return c.json({ error: 'Failed to load interview types' }, 502);
    }

    const interview_types = Array.isArray(res.data) ? res.data : [];
    /**
     * Set longer cache window since active interview types supported by MockSignal
     * doesn't change very frequently
     */
    c.header('Cache-Control', 'private, max-age=300');
    return c.json({ interview_types });
  } catch (err) {
    logError('interview_types.list', err, c);
    return c.json({ error: 'Failed to load interview types' }, 500);
  }
});