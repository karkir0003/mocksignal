import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { getInterviewerEvaluations } from '../_shared/queries';

export const evaluationsRoutes = new Hono<WorkerHonoEnv>();

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

evaluationsRoutes.use('*', requireAuth);

evaluationsRoutes.get('/', async (c) => {
  const { token, profile } = c.get('auth');

  if (profile.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const rawLimit = c.req.query('limit');
  let limit = DEFAULT_LIMIT;
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) {
      return c.json({ error: 'Invalid limit parameter' }, 400);
    }
    limit = Number(rawLimit);
    if (limit < 1 || limit > MAX_LIMIT) {
      return c.json({ error: 'Invalid limit parameter' }, 400);
    }
  }

  const rawOffset = c.req.query('offset');
  let offset = 0;
  if (rawOffset !== undefined) {
    if (!/^\d+$/.test(rawOffset)) {
      return c.json({ error: 'Invalid offset parameter' }, 400);
    }
    offset = Number(rawOffset);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_evaluations',
      getInterviewerEvaluations(config, { token, limit, offset }),
      'Interviewer evaluations query'
    );

    if (!res.ok) {
      return c.json({ error: 'Failed to load evaluations' }, 502);
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    const has_more = rows.length > limit;
    const evaluations = has_more ? rows.slice(0, limit) : rows;

    c.header('Cache-Control', 'private, no-store');
    return c.json({ evaluations, has_more });
  } catch {
    return c.json({ error: 'Failed to load evaluations' }, 500);
  }
});