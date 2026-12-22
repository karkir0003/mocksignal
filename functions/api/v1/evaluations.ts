import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import {
  getInterviewerEvaluations,
  submitEvaluation,
  type SubmitEvaluationInput,
  type SubmitEvaluationScoreInput,
} from '../_shared/queries';
import { isValidUuid } from '../_shared/validation';
import { logError } from '../_shared/log';

export const evaluationsRoutes = new Hono<WorkerHonoEnv>();

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_HIREABILITY = new Set([
  'No Hire',
  'Partial Hire',
  'Hire',
  'Strong Hire',
] as const);

type Hireability = SubmitEvaluationInput['hireability'];

function parseSubmitEvaluationBody(
  body: unknown
): { ok: true; data: SubmitEvaluationInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const raw = body as Record<string, unknown>;

  const candidateEmail =
    typeof raw.candidate_email === 'string'
      ? raw.candidate_email.trim().toLowerCase()
      : '';
  if (!candidateEmail || !EMAIL_REGEX.test(candidateEmail)) {
    return { ok: false, error: 'Invalid candidate_email' };
  }

  const candidateName =
    typeof raw.candidate_name === 'string' ? raw.candidate_name.trim() : '';
  if (!candidateName) {
    return { ok: false, error: 'candidate_name is required' };
  }

  const interviewTypeId =
    typeof raw.interview_type_id === 'string' ? raw.interview_type_id.trim() : '';
  if (!isValidUuid(interviewTypeId)) {
    return { ok: false, error: 'Invalid interview_type_id' };
  }

  let questionId: string | null = null;
  if (raw.question_id !== undefined && raw.question_id !== null) {
    if (typeof raw.question_id !== 'string' || !isValidUuid(raw.question_id.trim())) {
      return { ok: false, error: 'Invalid question_id' };
    }
    questionId = raw.question_id.trim();
  }

  let questionTitle: string | null = null;
  if (raw.question_title !== undefined && raw.question_title !== null) {
    if (typeof raw.question_title !== 'string') {
      return { ok: false, error: 'Invalid question_title' };
    }
    questionTitle = raw.question_title.trim() || null;
  }

  if (questionId === null && !questionTitle) {
    return { ok: false, error: 'question_title is required when question_id is not provided' };
  }

  let saveQuestionToBank = false;
  if (raw.save_question_to_bank !== undefined) {
    if (typeof raw.save_question_to_bank !== 'boolean') {
      return { ok: false, error: 'save_question_to_bank must be a boolean' };
    }
    saveQuestionToBank = raw.save_question_to_bank;
  }

  const hireability =
    typeof raw.hireability === 'string' ? raw.hireability.trim() : '';
  if (!ALLOWED_HIREABILITY.has(hireability as Hireability)) {
    return { ok: false, error: 'Invalid hireability verdict' };
  }

  const overallFeedback =
    typeof raw.overall_feedback === 'string' ? raw.overall_feedback.trim() : '';
  if (!overallFeedback) {
    return { ok: false, error: 'overall_feedback is required' };
  }

  let interviewedAt: string | null = null;
  if (raw.interviewed_at !== undefined && raw.interviewed_at !== null) {
    if (typeof raw.interviewed_at !== 'string' || !DATE_REGEX.test(raw.interviewed_at.trim())) {
      return { ok: false, error: 'Invalid interviewed_at date (expected YYYY-MM-DD)' };
    }
    interviewedAt = raw.interviewed_at.trim();
  }

  if (!Array.isArray(raw.scores) || raw.scores.length === 0) {
    return { ok: false, error: 'scores must be a non-empty array' };
  }

  const seenKeys = new Set<string>();
  const scores: SubmitEvaluationScoreInput[] = [];
  for (const item of raw.scores) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each score entry must be an object' };
    }
    const entry = item as Record<string, unknown>;
    const criterionKey =
      typeof entry.criterion_key === 'string' ? entry.criterion_key.trim() : '';
    if (!criterionKey) {
      return { ok: false, error: 'Each score entry must include a valid criterion_key' };
    }
    if (seenKeys.has(criterionKey)) {
      return { ok: false, error: 'Duplicate criterion_key values are not allowed in scores' };
    }
    if (
      typeof entry.score !== 'number' ||
      !Number.isInteger(entry.score) ||
      entry.score < 1 ||
      entry.score > 5
    ) {
      return { ok: false, error: 'Each score must be an integer between 1 and 5' };
    }
    if (
      entry.justification !== undefined &&
      entry.justification !== null &&
      typeof entry.justification !== 'string'
    ) {
      return { ok: false, error: 'score justification must be a string' };
    }

    seenKeys.add(criterionKey);
    scores.push({
      criterion_key: criterionKey,
      score: entry.score,
      justification:
        typeof entry.justification === 'string' ? entry.justification.trim() : '',
    });
  }

  return {
    ok: true,
    data: {
      candidate_email: candidateEmail,
      candidate_name: candidateName,
      interview_type_id: interviewTypeId,
      question_id: questionId,
      question_title: questionTitle,
      save_question_to_bank: saveQuestionToBank,
      hireability: hireability as Hireability,
      overall_feedback: overallFeedback,
      interviewed_at: interviewedAt,
      scores,
    },
  };
}

evaluationsRoutes.use('*', requireAuth);

evaluationsRoutes.get('/', async (c) => {
  const { token, profile } = c.get('auth');

  if (profile.role !== 'admin' && profile.role !== 'interviewer') {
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
      getInterviewerEvaluations(config, {
        token,
        limit,
        offset,
        interviewerId: profile.role === 'interviewer' ? profile.id : undefined,
      }),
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
  } catch (err) {
    logError('evaluations.list', err, c);
    return c.json({ error: 'Failed to load evaluations' }, 500);
  }
});

evaluationsRoutes.post('/', async (c) => {
  const { token, user, profile, capabilities } = c.get('auth');

  if (profile.role !== 'admin' && profile.role !== 'interviewer') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseSubmitEvaluationBody(rawBody);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  if (parsed.data.save_question_to_bank && !capabilities.canManageQuestions) {
    return c.json({ error: 'Only admins can save questions to the question bank' }, 403);
  }

  // Admins are exempt so they can run test evaluations on themselves.
  if (
    profile.role !== 'admin' &&
    [user.email, profile.email.trim().toLowerCase()].includes(parsed.data.candidate_email)
  ) {
    return c.json({ error: 'You cannot submit an evaluation for yourself' }, 403);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_submit_evaluation',
      submitEvaluation(config, { token, input: parsed.data }),
      'Submit evaluation RPC'
    );

    if (!res.ok) {
      if (res.status === 400) {
        return c.json({ error: 'Invalid evaluation submission' }, 400);
      }
      if (res.status === 401) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      if (res.status === 403) {
        return c.json({ error: 'Forbidden' }, 403);
      }
      // Check the code too: PostgREST also returns 409 for unique and foreign key violations.
      if (res.status === 409 && res.error?.code === 'PT409') {
        return c.json(
          {
            error:
              'This question already exists in the question bank. Please select it from the dropdown.',
          },
          409
        );
      }
      return c.json({ error: 'Failed to submit evaluation' }, 502);
    }

    if (
      !res.data ||
      typeof res.data !== 'object' ||
      !res.data.evaluation_id ||
      !res.data.public_token
    ) {
      return c.json({ error: 'Failed to submit evaluation' }, 502);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json(res.data, 201);
  } catch (err) {
    logError('evaluations.submit', err, c);
    return c.json({ error: 'Failed to submit evaluation' }, 500);
  }
});