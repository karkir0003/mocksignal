import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import type { RubricCriterion } from '../../../src/types';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import {
  updateRubricCriterion,
  type UpdateRubricCriterionInput,
} from '../_shared/queries';
import { fetchSupabaseJson } from '../_shared/supabase';
import { isValidUuid } from '../_shared/validation';
import { logError } from '../_shared/log';

export const rubricRoutes = new Hono<WorkerHonoEnv>();

const VALID_SCALE_KEYS = new Set(['1', '2', '3', '4', '5']);

function parseScaleDescriptions(
  value: unknown
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'scale_descriptions must be a JSON object' };
  }

  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length !== 5 || keys.some((k) => !VALID_SCALE_KEYS.has(k))) {
    return {
      ok: false,
      error: 'scale_descriptions must contain exactly keys "1" through "5"',
    };
  }

  const normalized: Record<string, unknown> = {};
  for (const key of ['1', '2', '3', '4', '5']) {
    const entry = raw[key];

    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed) {
        return {
          ok: false,
          error: `scale_descriptions["${key}"] must be a non-empty string`,
        };
      }
      normalized[key] = trimmed;
      continue;
    }

    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const description =
        typeof obj.description === 'string' ? obj.description.trim() : '';
      if (!description) {
        return {
          ok: false,
          error: `scale_descriptions["${key}"].description must be a non-empty string`,
        };
      }

      if (obj.example !== undefined && obj.example !== null && typeof obj.example !== 'string') {
        return {
          ok: false,
          error: `scale_descriptions["${key}"].example must be a string or null`,
        };
      }

      const example =
        typeof obj.example === 'string' ? obj.example.trim() || null : null;
      normalized[key] = example ? { description, example } : { description };
      continue;
    }

    return {
      ok: false,
      error: `scale_descriptions["${key}"] must be a non-empty string or { description, example? } object`,
    };
  }

  return { ok: true, data: normalized };
}

function parseUpdateRubricCriterionBody(
  body: unknown
): { ok: true; data: UpdateRubricCriterionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const raw = body as Record<string, unknown>;
  const patch: UpdateRubricCriterionInput = {};

  if (raw.label !== undefined) {
    if (typeof raw.label !== 'string' || !raw.label.trim()) {
      return { ok: false, error: 'label must be a non-empty string' };
    }
    patch.label = raw.label.trim();
  }

  if (raw.display_order !== undefined) {
    if (
      typeof raw.display_order !== 'number' ||
      !Number.isInteger(raw.display_order) ||
      raw.display_order < 0
    ) {
      return { ok: false, error: 'display_order must be a non-negative integer' };
    }
    patch.display_order = raw.display_order;
  }

  if (raw.scale_descriptions !== undefined) {
    const parsedScale = parseScaleDescriptions(raw.scale_descriptions);
    if (!parsedScale.ok) {
      return parsedScale;
    }
    patch.scale_descriptions = parsedScale.data;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'At least one updatable field is required' };
  }

  return { ok: true, data: patch };
}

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
  } catch (err) {
    logError('rubrics.list', err, c);
    return c.json({ error: 'Failed to load rubric criteria' }, 500);
  }
});

/**
 * PATCH /api/v1/rubrics/:id
 * Updates a rubric criterion's label, display_order, or scale_descriptions.
 * Admin-only (`capabilities.canManageRubrics`).
 */
rubricRoutes.patch('/:id', requireAuth, async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageRubrics) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const id = c.req.param('id').trim();
  if (!isValidUuid(id)) {
    return c.json({ error: 'Invalid rubric criterion id' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseUpdateRubricCriterionBody(rawBody);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_update_rubric_criterion',
      updateRubricCriterion(config, { token, id, input: parsed.data }),
      'Update rubric criterion'
    );

    if (!res.ok) {
      if (res.status === 400) return c.json({ error: 'Invalid rubric criterion payload' }, 400);
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) return c.json({ error: 'Forbidden' }, 403);
      return c.json({ error: 'Failed to update rubric criterion' }, 502);
    }

    const row = Array.isArray(res.data) ? res.data[0] : null;
    if (!row) {
      return c.json({ error: 'Rubric criterion not found' }, 404);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json({ criterion: row });
  } catch (err) {
    logError('rubrics.update', err, c);
    return c.json({ error: 'Failed to update rubric criterion' }, 500);
  }
});