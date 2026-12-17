import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import type { RubricCriterion } from '../../../src/types';
import { getSupabaseConfig, type WorkerApiEnv } from '../_shared/env';
import { fetchSupabaseJson } from '../_shared/supabase';
import { isValidUuid } from '../_shared/validation';

export const rubricRoutes = new Hono<{ Bindings: WorkerApiEnv }>();

/**
 * GET /api/v1/rubrics/:interview_type_id
 * Get rubric criteria for a given interview type id.
 *
 * By default this returns every criterion for the track (active and inactive).
 * Pass `?active=true` to filter to the active/current rubric only.
 */

rubricRoutes.get('/:interview_type_id', async (c) => {
  const interviewTypeId = c.req.param('interview_type_id')?.trim();
  if (!isValidUuid(interviewTypeId)) {
    return c.json({ error: 'Invalid interview type ID' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  const activeOnly = c.req.query('active') === 'true';

  try {
    const activeFilter = activeOnly ? '&is_active=eq.true' : '';
    const path = `/rest/v1/rubric_criteria?select=id,interview_type_id,criterion_key,label,scale_descriptions,display_order,is_active&interview_type_id=eq.${encodeURIComponent(interviewTypeId)}${activeFilter}&order=display_order.asc`;

    const res = await wrapTime(
      c,
      'db_rubric',
      fetchSupabaseJson<RubricCriterion[]>(config, path),
      'Track rubric criteria'
    );

    if (!res.ok) {
      return c.json({ error: 'Failed to load rubric criteria' }, 502);
    }

    /**
     * Rubric items for a given interview type id don't really change that frequently. Only an admin can 
     * enhance the rubric
     * 
     * We set the cache to public with max-age=300 (5 minutes) to allow this data to be served across all users
     * and balance between data freshness and endpoint latency
     */
    const criteria = Array.isArray(res.data) ? res.data : [];

    c.header('Cache-Control', 'public, max-age=300');
    return c.json({
      interview_type_id: interviewTypeId,
      criteria,
    });
  } catch {
    return c.json({ error: 'Failed to load rubric criteria' }, 500);
  }
});