import { afterAll, beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  getInterviewTypes,
  type InterviewTypeRow,
} from '../../../functions/api/_shared/queries';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

vi.mock('../../../functions/api/_shared/queries', () => ({
  getInterviewTypes: vi.fn(),
}));

const mockedGetInterviewTypes = vi.mocked(getInterviewTypes);

const mockInterviewTypes: InterviewTypeRow[] = [
  { id: 'type-1', slug: 'dsa', name: 'DSA / LeetCode', display_order: 1 },
  { id: 'type-2', slug: 'lld', name: 'LLD Coding', display_order: 2 },
];

describe('GET /api/v1/interview-types', () => {
  let jwks: SyntheticJwksFixture;
  let mockEnv: { SUPABASE_URL: string; SUPABASE_ANON_KEY: string };

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('interview-types-kid');
    mockEnv = {
      SUPABASE_URL: jwks.supabaseUrl,
      SUPABASE_ANON_KEY: 'test-anon-key',
    };
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  function stubAuthFetch(role: 'admin' | 'interviewer' | 'candidate') {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === jwks.jwksUrl) {
          return jwksJsonResponse(jwks);
        }

        if (url.includes('/rest/v1/profiles')) {
          return new Response(
            JSON.stringify([
              {
                id: 'user-1',
                email: `${role}@mocksignal.dev`,
                role,
                created_at: '2026-01-01T00:00:00Z',
                email_confirmed_at: '2026-01-01T00:00:00Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('Unexpected fetch URL', { status: 500 });
      })
    );
  }

  it('returns 401 when Authorization header is missing', async () => {
    const res = await apiApp.request('/api/v1/interview-types', {}, mockEnv);
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
    expect(mockedGetInterviewTypes).not.toHaveBeenCalled();
  });

  it('returns 401 when Bearer token is invalid', async () => {
    stubAuthFetch('admin');

    const res = await apiApp.request(
      '/api/v1/interview-types',
      { headers: { Authorization: 'Bearer invalid-token' } },
      mockEnv
    );

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
    expect(mockedGetInterviewTypes).not.toHaveBeenCalled();
  });

  it('returns 403 for candidate role without querying Supabase', async () => {
    stubAuthFetch('candidate');
    const auth = await jwks.signBearerToken({ email: 'candidate@mocksignal.dev' });

    const res = await apiApp.request(
      '/api/v1/interview-types',
      { headers: { Authorization: auth } },
      mockEnv
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
    expect(mockedGetInterviewTypes).not.toHaveBeenCalled();
  });

  it.each(['admin', 'interviewer'] as const)(
    'returns active interview types with cache and timing headers for %s',
    async (role) => {
      stubAuthFetch(role);
      mockedGetInterviewTypes.mockResolvedValue({
        ok: true,
        status: 200,
        data: mockInterviewTypes,
      } as never);

      const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });
      const rawToken = auth.replace(/^Bearer\s+/, '');

      const res = await apiApp.request(
        '/api/v1/interview-types',
        { headers: { Authorization: auth } },
        mockEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, max-age=300');
      expect(res.headers.get('Server-Timing')).toContain('db_interview_types');
      expect(mockedGetInterviewTypes).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        { token: rawToken }
      );
      expect(await res.json()).toEqual({ interview_types: mockInterviewTypes });
    }
  );

  it('returns 502 when upstream Supabase query fails', async () => {
    stubAuthFetch('admin');
    mockedGetInterviewTypes.mockResolvedValue({
      ok: false,
      status: 500,
      data: null,
    } as never);

    const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });
    const res = await apiApp.request(
      '/api/v1/interview-types',
      { headers: { Authorization: auth } },
      mockEnv
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Failed to load interview types' });
  });

  it('returns 500 when Supabase query throws', async () => {
    stubAuthFetch('admin');
    mockedGetInterviewTypes.mockRejectedValue(new Error('network error'));

    const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });
    const res = await apiApp.request(
      '/api/v1/interview-types',
      { headers: { Authorization: auth } },
      mockEnv
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to load interview types' });
  });
});