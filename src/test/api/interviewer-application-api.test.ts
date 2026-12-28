import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const APPLY = '/api/v1/interviewers';
const ME = '/api/v1/interviewers/me';
const ANSWERS = { seniority: 'senior', experience: 'light', tracks: ['dsa', 'lld'] };

describe('Applying to become an interviewer', () => {
  let jwks: SyntheticJwksFixture;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('interviewer-application-kid');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Signs in as `role` and answers the application or record request with `response`. */
  function stubSupabase(response: Response, role = 'candidate', emailConfirmedAt: string | null = '2026-01-01T00:00:00Z') {
    const db = vi.fn(async (_url: string, _init?: RequestInit) => response);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === jwks.jwksUrl) return jwksJsonResponse(jwks);
        if (url.includes('/rest/v1/profiles')) {
          return Response.json([
            {
              id: 'caller-1',
              email: 'caller@mocksignal.dev',
              role,
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: emailConfirmedAt,
            },
          ]);
        }
        if (/\/rest\/v1\/(rpc\/apply_as_interviewer$|interviewers\?)/.test(url)) return db(url, init);
        throw new Error(`Unexpected fetch: ${url}`);
      })
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return db;
  }

  async function call(path: string, body?: unknown, signedIn = true, env = {}) {
    const token = await jwks.signBearerToken({ email: 'caller@mocksignal.dev' });
    const res = await apiApp.request(
      path,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: signedIn ? { Authorization: token } : {},
        body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
      },
      { SUPABASE_URL: jwks.supabaseUrl, SUPABASE_ANON_KEY: 'test-anon-key', ...env }
    );
    return { res, token };
  }

  const applied = () => new Response(null, { status: 204 });

  describe('POST /interviewers', () => {
    it('submits only the answers, using the caller token', async () => {
      const db = stubSupabase(applied());
      // The caller cannot approve themselves, choose a source, or apply for someone else
      const { res, token } = await call(APPLY, {
        ...ANSWERS,
        status: 'approved',
        source: 'admin_manual',
        user_id: 'someone-else',
      });

      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ interviewer: { status: 'pending' } });
      const init = db.mock.calls[0][1]!;
      expect(new Headers(init.headers).get('Authorization')).toBe(token);
      expect(JSON.parse(String(init.body))).toEqual({
        p_seniority: 'senior',
        p_experience: 'light',
        p_tracks: ['dsa', 'lld'],
      });
    });

    it.each([
      ['invalid JSON', '{', 'Invalid JSON body'],
      ['a body that is not an object', [], 'Request body must be a JSON object'],
      ['no seniority', { ...ANSWERS, seniority: undefined }, 'Choose your seniority level'],
      ['an unknown seniority', { ...ANSWERS, seniority: 'toString' }, 'Choose your seniority level'],
      ['an unknown experience', { ...ANSWERS, experience: 'lots' }, 'Choose your interviewing experience'],
      ['no tracks', { ...ANSWERS, tracks: [] }, 'Choose at least one valid interview type'],
      ['tracks that are not a list', { ...ANSWERS, tracks: 'dsa' }, 'Choose at least one valid interview type'],
      ['tracks that are not text', { ...ANSWERS, tracks: [1] }, 'Choose at least one valid interview type'],
    ])('returns 400 for %s', async (_name, body, error) => {
      const db = stubSupabase(applied());
      const { res } = await call(APPLY, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
      expect(db).not.toHaveBeenCalled();
    });

    it('returns 403 for an unverified email', async () => {
      const db = stubSupabase(applied(), 'candidate', null);
      expect((await call(APPLY, ANSWERS)).res.status).toBe(403);
      expect(db).not.toHaveBeenCalled();
    });

    it.each([
      [400, '22023', 'Choose at least one valid track', 400, 'Choose at least one valid interview type'],
      [401, 'PGRST301', 'JWT expired', 401, 'Unauthorized'],
      [403, '42501', 'Forbidden: only candidates with a verified email can apply', 403, 'Forbidden: only candidates with a verified email can apply'],
      [403, '42501', 'permission denied for table interviewers', 403, 'Forbidden'],
      [404, 'PGRST202', 'Could not find the function', 502, 'Failed to submit application'],
      [409, 'PT409', 'You have already applied', 409, 'You have already applied'],
      [409, '23505', 'internal detail', 502, 'Failed to submit application'],
      [500, 'XX000', 'internal detail', 502, 'Failed to submit application'],
    ])('maps database error %i %s "%s" to %i', async (status, code, message, expected, error) => {
      stubSupabase(Response.json({ code, message }, { status }));
      const { res } = await call(APPLY, ANSWERS);
      expect(res.status).toBe(expected);
      expect(await res.json()).toEqual({ error });
    });
  });

  describe('GET /interviewers/me', () => {
    it.each(['candidate', 'interviewer', 'admin'])('returns only the status of a %s', async (role) => {
      const db = stubSupabase(Response.json([{ status: 'denied' }]), role);
      const { res } = await call(ME);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await res.json()).toEqual({ interviewer: { status: 'denied' }, support_email: null });
      // Admins can read every record, so the query must ask for the caller's
      const params = new URL(db.mock.calls[0][0]).searchParams;
      expect(params.get('user_id')).toBe('eq.caller-1');
      expect(params.get('select')).toBe('status');
    });

    it('returns null when there is no record', async () => {
      stubSupabase(Response.json([]));
      const { res } = await call(ME, undefined, true, { SUPPORT_EMAIL: 'support@mocksignal.dev' });
      expect(await res.json()).toEqual({
        interviewer: null,
        support_email: 'support@mocksignal.dev',
      });
    });

    it('hides database errors', async () => {
      stubSupabase(Response.json({ message: 'internal detail' }, { status: 500 }));
      const { res } = await call(ME);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'Failed to load interviewer status' });
    });
  });

  it.each([
    ['POST', APPLY, ANSWERS],
    ['GET', ME, undefined],
  ])('returns 401 for a signed-out %s %s', async (_method, path, body) => {
    const db = stubSupabase(applied());
    expect((await call(path, body, false)).res.status).toBe(401);
    expect(db).not.toHaveBeenCalled();
  });
});
