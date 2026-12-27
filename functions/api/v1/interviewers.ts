import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { sendInterviewerEmail } from '../_shared/interviewerEmails';
import { logError } from '../_shared/log';
import {
  getInterviewerContact,
  reviewApplication,
  type ReviewApplicationInput,
} from '../_shared/queries';
import { isValidUuid, parseReason } from '../_shared/validation';

export const interviewersRoutes = new Hono<WorkerHonoEnv>();

function parseDecisionBody(
  body: unknown
): { ok: true; data: Omit<ReviewApplicationInput, 'user_id'> } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const { decision, reason } = body as Record<string, unknown>;
  if (decision !== 'approved' && decision !== 'denied') {
    return { ok: false, error: 'decision must be approved or denied' };
  }
  const parsedReason = parseReason(reason);
  if (!parsedReason.ok) return parsedReason;
  return { ok: true, data: { decision, reason: parsedReason.reason } };
}

interviewersRoutes.use('*', requireAuth);

/**
 * PATCH /api/v1/interviewers/:userId
 * Approves or denies an application, and emails the applicant. Only admins can call this endpoint.
 */
interviewersRoutes.patch('/:userId', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageRoles) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const userId = c.req.param('userId').trim();
  if (!isValidUuid(userId)) {
    return c.json({ error: 'Invalid user id' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseDecisionBody(rawBody);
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
      'db_review_application',
      reviewApplication(config, { token, input: { user_id: userId, ...parsed.data } }),
      'Review application RPC'
    );

    if (!res.ok || !res.data) {
      const { code, message } = res.error ?? {};
      if (res.status === 400) return c.json({ error: 'Invalid decision' }, 400);
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) {
        // The database function explains its refusals; hide any other database message
        return c.json({ error: message?.startsWith('Forbidden: ') ? message : 'Forbidden' }, 403);
      }
      // Check the codes too: PostgREST uses the same statuses for its own errors
      if (code === 'PT404') return c.json({ error: 'No application found' }, 404);
      if (code === 'PT409') {
        return c.json({ error: 'There is no pending application to deny' }, 409);
      }
      return c.json({ error: 'Failed to review application' }, 502);
    }

    c.header('Cache-Control', 'private, no-store');
    if (!res.data.changed) return c.json(res.data);
    const notification = await sendInterviewerEmail(c, config, { token, userId });
    return c.json({ ...res.data, notification });
  } catch (err) {
    logError('interviewers.review', err, c);
    return c.json({ error: 'Failed to review application' }, 500);
  }
});

/**
 * POST /api/v1/interviewers/:userId/notification
 * Sends the latest decision email again, only if it failed. Only admins can call this endpoint.
 */
interviewersRoutes.post('/:userId/notification', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageRoles) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const userId = c.req.param('userId').trim();
  if (!isValidUuid(userId)) {
    return c.json({ error: 'Invalid user id' }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_interviewer_contact',
      getInterviewerContact(config, { token, userId }),
      'Interviewer contact RPC'
    );
    if (!res.ok || !res.data) {
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) return c.json({ error: 'Forbidden' }, 403);
      if (res.error?.code === 'PT404') {
        return c.json({ error: 'No interviewer record found' }, 404);
      }
      return c.json({ error: 'Failed to load interviewer record' }, 502);
    }
    if (res.data.notification_status !== 'failed') {
      return c.json({ error: 'There is no failed email to resend' }, 409);
    }

    const notification = await sendInterviewerEmail(c, config, { token, userId, contact: res.data });
    if (notification === 'failed') {
      return c.json({ error: 'Failed to send email' }, 502);
    }
    c.header('Cache-Control', 'private, no-store');
    return c.json({ user_id: userId, notification });
  } catch (err) {
    logError('interviewers.resend', err, c);
    return c.json({ error: 'Failed to send email' }, 500);
  }
});
