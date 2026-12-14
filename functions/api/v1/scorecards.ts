import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import {
  resolveTrackCriteriaMap,
  resolveTrackId,
  type TrackCriterionFields,
  type TrackSummary,
} from '../../../src/lib/rubricMatching';
import type { PublicScorecard } from '../../../src/types';
import { getSupabaseConfig, type WorkerApiEnv } from '../_shared/env';
import { fetchSupabaseJson } from '../_shared/supabase';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const scorecardRoutes = new Hono<{ Bindings: WorkerApiEnv }>();

/**
 * GET /api/v1/scorecards/:token
 * Resolves a public evaluation scorecard with track-scoped rubric labels and calibration scales
 * merged directly onto each evaluated criterion score.
 *
 * `Server-Timing` metrics (`db_scorecard`, `db_tracks`, `db_rubric`, `total`) are in ms.
 * Because `db_scorecard` and `db_tracks` run concurrently, `total ~= max(db_scorecard, db_tracks) + db_rubric`.
 */
scorecardRoutes.get('/:token', async (c) => {
  const token = c.req.param('token')?.trim();
  if (!token || !UUID_REGEX.test(token)) {
    return c.json({ error: 'Invalid scorecard token' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const [rpcRes, typesRes] = await Promise.all([
      wrapTime(
        c,
        'db_scorecard',
        fetchSupabaseJson<PublicScorecard | null>(config, '/rest/v1/rpc/get_evaluation_by_token', {
          method: 'POST',
          body: { p_token: token },
        }),
        'Scorecard RPC'
      ),
      wrapTime(
        c,
        'db_tracks',
        fetchSupabaseJson<TrackSummary[]>(
          config,
          '/rest/v1/interview_types?select=id,name&is_active=eq.true'
        ),
        'Active tracks'
      ),
    ]);

    if (!rpcRes.ok || !typesRes.ok) {
      return c.json({ error: 'Failed to load evaluation scorecard' }, 502);
    }

    const scorecard = rpcRes.data;
    if (!scorecard || !scorecard.id) {
      return c.json({ error: 'Evaluation scorecard not found' }, 404);
    }

    const typesList = Array.isArray(typesRes.data) ? typesRes.data : [];
    const resolvedTypeId = resolveTrackId(typesList, scorecard);
    const criteriaPath = resolvedTypeId
      ? `/rest/v1/rubric_criteria?select=interview_type_id,criterion_key,label,scale_descriptions&is_active=eq.true&interview_type_id=eq.${encodeURIComponent(resolvedTypeId)}`
      : '/rest/v1/rubric_criteria?select=interview_type_id,criterion_key,label,scale_descriptions&is_active=eq.true';

    const criteriaRes = await wrapTime(
      c,
      'db_rubric',
      fetchSupabaseJson<TrackCriterionFields[]>(config, criteriaPath),
      'Track rubric criteria'
    );
    if (!criteriaRes.ok) {
      return c.json({ error: 'Failed to load evaluation scorecard' }, 502);
    }

    const criteriaList = Array.isArray(criteriaRes.data) ? criteriaRes.data : [];
    const criteriaMap = resolveTrackCriteriaMap(criteriaList, typesList, scorecard);
    const enrichedScores = (scorecard.scores ?? []).map((item) => {
      const criterion = criteriaMap[item.criterion_key];
      return {
        criterion_key: item.criterion_key,
        criterion_label: criterion?.label || item.criterion_label,
        score: item.score,
        justification: item.justification,
        ...(criterion?.scale_descriptions
          ? { scale_descriptions: criterion.scale_descriptions }
          : {}),
      };
    });

    c.header('Cache-Control', 'private, max-age=60');
    return c.json({
      scorecard: {
        ...scorecard,
        scores: enrichedScores,
      },
    });
  } catch {
    return c.json({ error: 'Failed to load evaluation scorecard' }, 500);
  }
});
