import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { getActiveQuestions } from '../_shared/queries';

export const questionsRoutes = new Hono<WorkerHonoEnv>();

questionsRoutes.use('*', requireAuth);

questionsRoutes.get('/', async (c) => {
  const { token, capabilities } = c.get('auth');

  if (!capabilities.canGrade) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_questions',
      getActiveQuestions(config, { token }),
      'Active questions query'
    );

    if (!res.ok) {
      return c.json({ error: 'Failed to load questions' }, 502);
    }

    const questions = Array.isArray(res.data) ? res.data : [];
    c.header('Cache-Control', 'private, no-store');
    return c.json({ questions });
  } catch {
    return c.json({ error: 'Failed to load questions' }, 500);
  }
});