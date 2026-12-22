import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import {
  createQuestion,
  deleteQuestion,
  findQuestionByTrackAndTitle,
  getActiveQuestions,
  updateQuestion,
  type CreateQuestionInput,
  type UpdateQuestionInput,
} from '../_shared/queries';
import { isValidUuid } from '../_shared/validation';
import { logError } from '../_shared/log';

export const questionsRoutes = new Hono<WorkerHonoEnv>();

function parseCreateQuestionBody(
  body: unknown
): { ok: true; data: CreateQuestionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const raw = body as Record<string, unknown>;
  const interviewTypeId =
    typeof raw.interview_type_id === 'string' ? raw.interview_type_id.trim() : '';
  if (!isValidUuid(interviewTypeId)) {
    return { ok: false, error: 'Invalid interview_type_id' };
  }

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) {
    return { ok: false, error: 'title is required' };
  }

  return {
    ok: true,
    data: { interview_type_id: interviewTypeId, title },
  };
}

function parseUpdateQuestionBody(
  body: unknown
): { ok: true; data: UpdateQuestionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const raw = body as Record<string, unknown>;
  const patch: UpdateQuestionInput = {};

  if (raw.interview_type_id !== undefined) {
    if (typeof raw.interview_type_id !== 'string' || !isValidUuid(raw.interview_type_id.trim())) {
      return { ok: false, error: 'Invalid interview_type_id' };
    }
    patch.interview_type_id = raw.interview_type_id.trim();
  }

  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string' || !raw.title.trim()) {
      return { ok: false, error: 'title must be a non-empty string' };
    }
    patch.title = raw.title.trim();
  }

  if (raw.is_active !== undefined) {
    if (typeof raw.is_active !== 'boolean') {
      return { ok: false, error: 'is_active must be a boolean' };
    }
    patch.is_active = raw.is_active;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'At least one updatable field is required' };
  }

  return { ok: true, data: patch };
}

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
  } catch (err) {
    logError('questions.list', err, c);
    return c.json({ error: 'Failed to load questions' }, 500);
  }
});

questionsRoutes.post('/', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageQuestions) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseCreateQuestionBody(rawBody);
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
      'db_create_question',
      createQuestion(config, { token, input: parsed.data }),
      'Create question'
    );

    if (!res.ok) {
      if (res.status === 400) return c.json({ error: 'Invalid question payload' }, 400);
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) return c.json({ error: 'Forbidden' }, 403);

      if (res.status === 409) {
        const existingRes = await findQuestionByTrackAndTitle(config, {
          token,
          interviewTypeId: parsed.data.interview_type_id,
          title: parsed.data.title,
        });
        const existing =
          existingRes.ok && Array.isArray(existingRes.data) ? existingRes.data[0] : null;

        if (!existing) {
          return c.json({ error: 'A question with this title already exists' }, 409);
        }
        if (existing.is_active) {
          return c.json(
            { error: 'An active question with this title already exists in this track' },
            409
          );
        }

        const reactivatedRes = await updateQuestion(config, {
          token,
          id: existing.id,
          // Use the admin's wording: the inactive row may hold an interviewer's casing
          input: { is_active: true, title: parsed.data.title },
        });
        const reactivated =
          reactivatedRes.ok && Array.isArray(reactivatedRes.data)
            ? reactivatedRes.data[0]
            : null;

        if (!reactivated) {
          return c.json({ error: 'Failed to reactivate question' }, 502);
        }

        c.header('Cache-Control', 'private, no-store');
        return c.json({ question: reactivated }, 200);
      }

      return c.json({ error: 'Failed to create question' }, 502);
    }

    const row = Array.isArray(res.data) ? res.data[0] : null;
    if (!row) {
      return c.json({ error: 'Failed to create question' }, 502);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json({ question: row }, 201);
  } catch (err) {
    logError('questions.create', err, c);
    return c.json({ error: 'Failed to create question' }, 500);
  }
});

questionsRoutes.patch('/:id', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageQuestions) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const id = c.req.param('id').trim();
  if (!isValidUuid(id)) {
    return c.json({ error: 'Invalid question id' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseUpdateQuestionBody(rawBody);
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
      'db_update_question',
      updateQuestion(config, { token, id, input: parsed.data }),
      'Update question'
    );

    if (!res.ok) {
      if (res.status === 400) return c.json({ error: 'Invalid question payload' }, 400);
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) return c.json({ error: 'Forbidden' }, 403);
      if (res.status === 409) {
        return c.json({ error: 'A question with this title already exists in this track' }, 409);
      }
      return c.json({ error: 'Failed to update question' }, 502);
    }

    const row = Array.isArray(res.data) ? res.data[0] : null;
    if (!row) {
      return c.json({ error: 'Question not found' }, 404);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json({ question: row });
  } catch (err) {
    logError('questions.update', err, c);
    return c.json({ error: 'Failed to update question' }, 500);
  }
});

questionsRoutes.delete('/:id', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageQuestions) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const id = c.req.param('id').trim();
  if (!isValidUuid(id)) {
    return c.json({ error: 'Invalid question id' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_delete_question',
      deleteQuestion(config, { token, id }),
      'Delete question'
    );

    if (!res.ok) {
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) return c.json({ error: 'Forbidden' }, 403);
      return c.json({ error: 'Failed to delete question' }, 502);
    }

    const row = Array.isArray(res.data) ? res.data[0] : null;
    if (!row) {
      return c.json({ error: 'Question not found' }, 404);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json({ id: row.id, deleted: true });
  } catch (err) {
    logError('questions.delete', err, c);
    return c.json({ error: 'Failed to delete question' }, 500);
  }
});