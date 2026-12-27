import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/api/v1/interviewers/${USER_ID}`;
const APPROVE = { decision: 'approved', reason: 'Strong background' };
const DENY = { decision: 'denied', reason: 'Needs more experience' };

type Role = 'admin' | 'interviewer' | 'candidate';

describe('PATCH /api/v1/interviewers/:userId', () => {
  let jwks: SyntheticJwksFixture;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('interviewers-kid');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Signs in as `role` and answers the database function call with the given status and body. */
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
        if (url.endsWith('/rest/v1/rpc/approve_interviewer')) return rpc(init);
        throw new Error(`Unexpected fetch: ${url}`);
      })
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return rpc;
  }

  async function review(body: unknown, path = PATH, signedIn = true) {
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

  it.each([
    ['approves', APPROVE, { user_id: USER_ID, role: 'interviewer', changed: true }],
    ['denies', DENY, { user_id: USER_ID, changed: true }],
    ['reports a repeated decision as unchanged', DENY, { user_id: USER_ID, changed: false }],
  ])('%s using the caller token', async (_name, body, result) => {
    const rpc = stubSupabase('admin', 200, result);
    const { res, token } = await review({ ...body, reason: `  ${body.reason} ` });

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual(result.changed ? { ...result, notification: 'simulated' } : result);
    const init = rpc.mock.calls[0][0]!;
    expect(new Headers(init.headers).get('Authorization')).toBe(token);
    expect(JSON.parse(String(init.body))).toEqual({
      p_user_id: USER_ID,
      p_decision: body.decision,
      p_reason: body.reason,
    });
  });

  it('returns 401 when signed out', async () => {
    const rpc = stubSupabase('admin');
    expect((await review(APPROVE, PATH, false)).res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['interviewer', 'candidate'] as const)('returns 403 for %ss', async (role) => {
    const rpc = stubSupabase(role);
    expect((await review(APPROVE)).res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['an invalid user id', APPROVE, '/api/v1/interviewers/not-a-uuid'],
    ['invalid JSON', '{', PATH],
    ['a body that is not an object', [], PATH],
    ['a missing decision', { reason: 'x' }, PATH],
    ['any other status', { decision: 'revoked', reason: 'x' }, PATH],
  ])('returns 400 for %s', async (_name, body, path) => {
    const rpc = stubSupabase('admin');
    expect((await review(body, path)).res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['approving without a reason', { decision: 'approved' }, 'reason is required'],
    ['denying with a blank reason', { decision: 'denied', reason: '  ' }, 'reason is required'],
    [
      'a reason that is too long',
      { decision: 'denied', reason: 'x'.repeat(501) },
      'reason must be at most 500 characters',
    ],
  ])('returns 400 and says why for %s', async (_name, body, error) => {
    const rpc = stubSupabase('admin');
    const { res } = await review(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [400, '22023', 'internal detail', 400, 'Invalid decision'],
    [401, 'PGRST301', 'JWT expired', 401, 'Unauthorized'],
    [403, '42501', 'Forbidden: this user has not verified their email', 403, 'Forbidden: this user has not verified their email'],
    [403, '42501', 'permission denied for table interviewers', 403, 'Forbidden'],
    [404, 'PT404', 'No application found', 404, 'No application found'],
    [404, 'PGRST202', 'Could not find the function', 502, 'Failed to review application'],
    [409, 'PT409', 'There is no pending application to deny', 409, 'There is no pending application to deny'],
    [409, '23505', 'internal detail', 502, 'Failed to review application'],
    [500, 'XX000', 'internal detail', 502, 'Failed to review application'],
  ])('maps database error %i %s "%s" to %i', async (status, code, message, expected, error) => {
    stubSupabase('admin', status, { code, message });
    const { res } = await review(DENY);
    expect(res.status).toBe(expected);
    expect(await res.json()).toEqual({ error });
  });
});
