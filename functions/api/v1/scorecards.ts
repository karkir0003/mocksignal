import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import type { PublicScorecard } from '../../../src/types';
import { getSupabaseConfig, type WorkerApiEnv } from '../_shared/env';
import { fetchSupabaseJson } from '../_shared/supabase';
import { isValidUuid } from '../_shared/validation';
import { logError } from '../_shared/log';

export const scorecardRoutes = new Hono<{ Bindings: WorkerApiEnv }>();

/**
 * GET /api/v1/scorecards/:token
 * Endpoint to get the scorecard for a given candidate's evaluation id (token)
 */
scorecardRoutes.get('/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!isValidUuid(token)) {
    return c.json({ error: 'Invalid scorecard token' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const rpcRes = await wrapTime(
      c,
      'db_scorecard',
      fetchSupabaseJson<PublicScorecard | null>(config, '/rest/v1/rpc/get_evaluation_by_token', {
        method: 'POST',
        body: { p_token: token },
      }),
      'Scorecard RPC'
    );

    if (!rpcRes.ok) {
      return c.json({ error: 'Failed to load evaluation scorecard' }, 502);
    }

    const scorecard = rpcRes.data;
    if (!scorecard || !scorecard.id) {
      return c.json({ error: 'Evaluation scorecard not found' }, 404);
    }

    /**
     * Right now, we don't allow for editing a candidate's scorecard once submitted, but this data should be specific for the
     * specific device viewing the data, hence we set the cache as private. 
     */
    c.header('Cache-Control', 'private, max-age=60');
    return c.json({ scorecard });
  } catch (err) {
    logError('scorecards.get', err, c);
    return c.json({ error: 'Failed to load evaluation scorecard' }, 500);
  }
});