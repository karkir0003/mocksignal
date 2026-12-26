import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const sampleEvaluations = [
  {
    id: 'eval-1',
    public_token: 'token-1',
    candidate_id: 'cand-1',
    interview_type_name: 'LLD Coding',
    question_title: 'Splitwise',
    hireability: 'Hire',
    interviewed_at: '2026-12-13',
    created_at: '2026-12-13T16:39:22Z',
    evaluation_scores: [
      {
        criterion_key: 'code_quality',
        criterion_label: 'Code Quality',
        score: 4,
      },
      {
        criterion_key: 'domain_modeling',
        criterion_label: 'Domain Modeling',
        score: 4,
      },
    ],
  },
  {
    id: 'eval-2',
    public_token: 'token-2',
    candidate_id: 'cand-1',
    interview_type_name: 'DSA / LeetCode',
    question_title: 'LRU Cache',
    hireability: 'Strong Hire',
    interviewed_at: '2026-12-07',
    created_at: '2026-12-07T16:39:22Z',
    evaluation_scores: [
      {
        criterion_key: 'optimality',
        criterion_label: 'Optimality',
        score: 5,
      },
      {
        criterion_key: 'communication',
        criterion_label: 'Communication',
        score: 4,
      },
    ],
  },
];

describe('GET /api/v1/history', () => {
  let jwks: SyntheticJwksFixture;
  let testEnv: WorkerApiEnv;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('history-kid');
    testEnv = {
      SUPABASE_URL: jwks.supabaseUrl,
      SUPABASE_ANON_KEY: 'test-anon-key',
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  function mockSupabaseResponses(options: {
    profileResponse?: Response | Error;
    evaluationsResponse?: Response | Error;
  }) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url === jwks.jwksUrl) {
        return jwksJsonResponse(jwks);
      }

      if (url.includes('/rest/v1/profiles')) {
        if (options.profileResponse instanceof Error) {
          throw options.profileResponse;
        }
        return (
          options.profileResponse ??
          new Response(
            JSON.stringify([
              {
                id: 'user-1',
                email: 'candidate@example.com',
                role: 'candidate',
                created_at: '2026-01-01T00:00:00Z',
                email_confirmed_at: '2026-01-01T00:00:00Z',
              },
            ]),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        );
      }

      if (url.includes('/rest/v1/evaluations')) {
        if (options.evaluationsResponse instanceof Error) {
          throw options.evaluationsResponse;
        }
        return (
          options.evaluationsResponse ??
          new Response(JSON.stringify(sampleEvaluations), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  }

  it('returns 401 when Authorization header is missing or malformed', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missingRes = await apiApp.request('/api/v1/history', {}, testEnv);
    expect(missingRes.status).toBe(401);

    const malformedRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: 'Basic abc123' } },
      testEnv,
    );
    expect(malformedRes.status).toBe(401);

    const emptyTokenRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: 'Bearer   ' } },
      testEnv,
    );
    expect(emptyTokenRes.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 401 when Bearer token is malformed or expired', async () => {
    mockSupabaseResponses({});

    const badRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: 'Bearer bad-token' } },
      testEnv,
    );
    expect(badRes.status).toBe(401);
    expect(badRes.headers.get('WWW-Authenticate')).toBe('Bearer');

    const expiredAuth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
      exp: '1s',
    });
    await new Promise((r) => setTimeout(r, 1100));

    const expiredRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: expiredAuth } },
      testEnv,
    );
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('returns 500 when Supabase env configuration is missing', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
    });
    const res = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      {},
    );
    expect(res.status).toBe(500);
  });

  it('fails closed with 502 on evaluations PostgREST HTTP failure and 500 on network error', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
    });

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'candidate@example.com',
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
      evaluationsResponse: new Response(JSON.stringify({ message: 'DB error' }), { status: 500 }),
    });

    const httpFailRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      testEnv,
    );
    expect(httpFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'candidate@example.com',
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
      evaluationsResponse: new Error('network down'),
    });

    const networkFailRes = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      testEnv,
    );
    expect(networkFailRes.status).toBe(500);
  });

  it('fails closed with 403 when profile row is missing', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
    });

    mockSupabaseResponses({
      profileResponse: new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    const res = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      testEnv,
    );
    expect(res.status).toBe(403);
  });

  it('fails closed with 403 when verified user has no email', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: '',
    });

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: null,
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      testEnv,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Authenticated user email is required' });
  });

  it.each([
    { role: 'admin' },
    { role: 'interviewer' },
    { role: 'candidate' },
  ])(
    'returns 200 with evaluations (empty or populated), Cache-Control: private, no-store, and Server-Timing for $role',
    async ({ role }) => {
      const auth = await jwks.signBearerToken({
        sub: 'user-1',
        email: 'user@example.com',
      });

      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'user@example.com',
              role,
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/history',
        { headers: { Authorization: auth } },
        testEnv,
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      const serverTiming = res.headers.get('Server-Timing') ?? '';
      expect(serverTiming).toContain('auth_verify;dur=');
      expect(serverTiming).toContain('db_history;dur=');
      expect(serverTiming).toContain('total;dur=');

      const body = await res.json();
      expect(body).toEqual({ evaluations: sampleEvaluations });
    },
  );

  it('returns 200 with empty evaluations array when no matches', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
    });

    mockSupabaseResponses({
      evaluationsResponse: new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'candidate@example.com',
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/v1/history',
      { headers: { Authorization: auth } },
      testEnv,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ evaluations: [] });
  });

  it('ignores query params like ?candidate_id=other or ?email=other', async () => {
    const auth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'candidate@example.com',
    });

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'candidate@example.com',
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const res = await apiApp.request(
      '/api/v1/history?candidate_id=other-user&email=other@example.com',
      { headers: { Authorization: auth } },
      testEnv,
    );

    expect(res.status).toBe(200);

    const evaluationsCall = fetchSpy.mock.calls.find((call) =>
      String(call[0]).includes('/rest/v1/evaluations'),
    );
    expect(evaluationsCall).toBeDefined();
    const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
    expect(queryUrl).toContain('candidates.email=eq.');
    expect(queryUrl).toContain('candidate@example.com');
    expect(queryUrl).not.toContain('other-user');
    expect(queryUrl).not.toContain('other@example.com');
  });
});