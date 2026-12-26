import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { logError } from '../_shared/log';
import { setUserRole, type SetUserRoleInput } from '../_shared/queries';
import { isValidUuid } from '../_shared/validation';

const MAX_REASON_LENGTH = 500;

export const usersRoutes = new Hono<WorkerHonoEnv>();

function parseRoleBody(
  body: unknown
): { ok: true; data: Omit<SetUserRoleInput, 'user_id'> } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const { role, reason } = body as Record<string, unknown>;
  if (role !== 'candidate' && role !== 'interviewer') {
    return { ok: false, error: 'role must be candidate or interviewer' };
  }
  if (reason === undefined || reason === null) {
    return { ok: true, data: { role, reason: null } };
  }
  if (typeof reason !== 'string' || reason.trim().length > MAX_REASON_LENGTH) {
    return { ok: false, error: `reason must be text of at most ${MAX_REASON_LENGTH} characters` };
  }
  return { ok: true, data: { role, reason: reason.trim() || null } };
}

usersRoutes.use('*', requireAuth);

/**
 * PATCH /api/v1/users/:id/role
 * Makes a user an interviewer or a candidate. Only admins can call this endpoint. Each change is audited
 */
usersRoutes.patch('/:id/role', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageRoles) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const id = c.req.param('id').trim();
  if (!isValidUuid(id)) {
    return c.json({ error: 'Invalid user id' }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = parseRoleBody(rawBody);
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
      'db_set_user_role',
      setUserRole(config, { token, input: { user_id: id, ...parsed.data } }),
      'Set user role RPC'
    );

    if (!res.ok) {
      if (res.status === 400) return c.json({ error: 'Invalid role change' }, 400);
      if (res.status === 401) return c.json({ error: 'Unauthorized' }, 401);
      if (res.status === 403) {
        // set_user_role explains its refusals; hide any other database message
        const message = res.error?.message;
        return c.json({ error: message?.startsWith('Forbidden: ') ? message : 'Forbidden' }, 403);
      }
      // Check the code too: PostgREST also returns 404 when the function itself is missing
      if (res.status === 404 && res.error?.code === 'PT404') {
        return c.json({ error: 'User not found' }, 404);
      }
      return c.json({ error: 'Failed to change role' }, 502);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json(res.data);
  } catch (err) {
    logError('users.set_role', err, c);
    return c.json({ error: 'Failed to change role' }, 500);
  }
});
