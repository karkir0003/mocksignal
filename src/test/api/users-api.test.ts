import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/api/v1/users/${USER_ID}/role`;

type Role = 'admin' | 'interviewer' | 'candidate';

describe('PATCH /api/v1/users/:id/role', () => {
  let jwks: SyntheticJwksFixture;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('users-kid');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Signs in as `role` and answers the `set_user_role` call with the given status and body. */
  function stubSupabase(role: Role, status = 200, body: unknown = {}) {
    const rpc = vi.fn(async (_init?: RequestInit) => Response.json(body, { status }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === jwks.jwksUrl) return jwksJsonResponse(jwks);
        if (url.includes('/rest/v1/profiles')) {
          return Response.json([
            {
              id: 'caller-1',
              email: `${role}@mocksignal.dev`,
              role,
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]);
        }
        if (url.endsWith('/rest/v1/rpc/set_user_role')) return rpc(init);
        throw new Error(`Unexpected fetch: ${url}`);
      })
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return rpc;
  }

  async function changeRole(body: unknown, path = PATH, signedIn = true) {
    const token = await jwks.signBearerToken({ email: 'caller@mocksignal.dev' });
    const res = await apiApp.request(
      path,
      {
        method: 'PATCH',
        headers: signedIn ? { Authorization: token } : {},
        body: typeof body === 'string' ? body : JSON.stringify(body),
      },
      { SUPABASE_URL: jwks.supabaseUrl, SUPABASE_ANON_KEY: 'test-anon-key' }
    );
    return { res, token };
  }

  it('changes the role using the caller token and returns the result', async () => {
    const result = { user_id: USER_ID, role: 'interviewer', changed: true };
    const rpc = stubSupabase('admin', 200, result);

    const { res, token } = await changeRole({ role: 'interviewer', reason: '  Joined the team ' });

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual(result);
    const init = rpc.mock.calls[0][0]!;
    expect(new Headers(init.headers).get('Authorization')).toBe(token);
    expect(JSON.parse(String(init.body))).toEqual({
      p_user_id: USER_ID,
      p_role: 'interviewer',
      p_reason: 'Joined the team',
    });
  });

  it('does not need a reason', async () => {
    const rpc = stubSupabase('admin', 200, { user_id: USER_ID, role: 'candidate', changed: false });
    const { res } = await changeRole({ role: 'candidate' });
    expect(res.status).toBe(200);
    expect(JSON.parse(String(rpc.mock.calls[0][0]!.body)).p_reason).toBeNull();
  });

  it('returns 401 when signed out', async () => {
    const rpc = stubSupabase('admin');
    const { res } = await changeRole({ role: 'interviewer' }, PATH, false);
    expect(res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['interviewer', 'candidate'] as const)('returns 403 for %ss', async (role) => {
    const rpc = stubSupabase(role);
    const { res } = await changeRole({ role: 'interviewer' });
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['an invalid user id', { role: 'interviewer' }, '/api/v1/users/not-a-uuid/role'],
    ['invalid JSON', '{', PATH],
    ['a body that is not an object', [], PATH],
    ['a missing role', {}, PATH],
    ['the admin role', { role: 'admin' }, PATH],
    ['a reason that is not text', { role: 'interviewer', reason: 1 }, PATH],
    ['a reason that is too long', { role: 'interviewer', reason: 'x'.repeat(501) }, PATH],
  ])('returns 400 for %s', async (_name, body, path) => {
    const rpc = stubSupabase('admin');
    const { res } = await changeRole(body, path);
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [400, '22023', 'Invalid role', 400, 'Invalid role change'],
    [401, 'PGRST301', 'JWT expired', 401, 'Unauthorized'],
    [403, '42501', 'Forbidden: this user has not verified their email', 403, 'Forbidden: this user has not verified their email'],
    [403, '42501', 'permission denied for table profiles', 403, 'Forbidden'],
    [404, 'PT404', 'User not found', 404, 'User not found'],
    [404, 'PGRST202', 'Could not find the function', 502, 'Failed to change role'],
    [500, 'XX000', 'internal detail', 502, 'Failed to change role'],
  ])('maps database error %i %s "%s" to %i', async (status, code, message, expected, error) => {
    stubSupabase('admin', status, { code, message });
    const { res } = await changeRole({ role: 'interviewer' });
    expect(res.status).toBe(expected);
    expect(await res.json()).toEqual({ error });
  });
});
