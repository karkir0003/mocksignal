import { Hono } from 'hono';
import { wrapTime } from 'hono/timing';
import { requireAuth, type WorkerHonoEnv } from '../_shared/auth';
import { getSupabaseConfig } from '../_shared/env';
import { sendInterviewerEmail } from '../_shared/interviewerEmails';
import { logError } from '../_shared/log';
import { parsePage } from '../_shared/pagination';
import {
  listUsers,
  setUserRole,
  USER_FILTERS,
  type SetUserRoleInput,
  type UserFilter,
} from '../_shared/queries';
import { isValidUuid, parseReason } from '../_shared/validation';

const MAX_SEARCH_LENGTH = 100;
const PAGE_LIMITS = { defaultLimit: 50, maxLimit: 100 };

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
  const parsedReason = parseReason(reason);
  if (!parsedReason.ok) return parsedReason;
  return { ok: true, data: { role, reason: parsedReason.reason } };
}

function isUserFilter(value: string): value is UserFilter {
  return (USER_FILTERS as readonly string[]).includes(value);
}

usersRoutes.use('*', requireAuth);

/**
 * GET /api/v1/users?filter=&search=&limit=&offset=
 * Lists users with their interviewer record, plus how many applications are pending. Only admins can call this endpoint.
 */
usersRoutes.get('/', async (c) => {
  const { token, capabilities } = c.get('auth');
  if (!capabilities.canManageRoles) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const filter = c.req.query('filter') ?? 'all';
  if (!isUserFilter(filter)) {
    return c.json({ error: 'Invalid filter parameter' }, 400);
  }

  const search = c.req.query('search')?.trim() || null;
  if (search && search.length > MAX_SEARCH_LENGTH) {
    return c.json({ error: 'Invalid search parameter' }, 400);
  }

  const parsedPage = parsePage(c.req.query(), PAGE_LIMITS);
  if (!parsedPage.ok) {
    return c.json({ error: parsedPage.error }, 400);
  }

  const config = getSupabaseConfig(c.env);
  if (!config) {
    return c.json({ error: 'Internal server error' }, 500);
  }

  try {
    const res = await wrapTime(
      c,
      'db_list_users',
      listUsers(config, { token, filter, search, ...parsedPage.page }),
      'List users RPC'
    );
    if (!res.ok || !res.data) {
      return c.json({ error: 'Failed to load users' }, 502);
    }

    c.header('Cache-Control', 'private, no-store');
    return c.json(res.data);
  } catch (err) {
    logError('users.list', err, c);
    return c.json({ error: 'Failed to load users' }, 500);
  }
});

/**
 * PATCH /api/v1/users/:id/role
 * Makes a user an interviewer or a candidate, and emails them. Only admins can call this endpoint. Each change is audited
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

    if (!res.ok || !res.data) {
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
    if (!res.data.changed) return c.json(res.data);
    const notification = await sendInterviewerEmail(c, config, { token, userId: id });
    return c.json({ ...res.data, notification });
  } catch (err) {
    logError('users.set_role', err, c);
    return c.json({ error: 'Failed to change role' }, 500);
  }
});
