import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

const sampleEvaluations: StaffEvaluation[] = [
  {
    id: 'eval-1',
    public_token: 'token-1',
    candidate_id: 'cand-1',
    interview_type_name: 'LLD Coding',
    question_title: 'Splitwise',
    hireability: 'Hire',
    interviewed_at: '2026-12-13',
    created_at: '2026-12-13T16:39:22Z',
    candidates: {
      id: 'cand-1',
      full_name: 'Alex Rivera',
      email: 'alex@example.com',
    },
    evaluation_scores: [
      {
        criterion_key: 'code_quality',
        criterion_label: 'Code Quality',
        score: 4,
      },
    ],
  },
];

interface StaffEvaluation {
  id: string;
  public_token: string;
  candidate_id: string;
  interview_type_name: string;
  question_title: string;
  hireability: string;
  interviewed_at: string | null;
  created_at: string;
  candidates: {
    id: string;
    full_name: string;
    email: string;
  } | null;
  evaluation_scores: {
    criterion_key: string;
    criterion_label: string;
    score: number;
  }[];
}

function mockSupabaseResponses(options: {
  userResponse?: Response | Error;
  profileResponse?: Response | Error;
  evaluationsResponse?: Response | Error;
}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.endsWith('/auth/v1/user')) {
      if (options.userResponse instanceof Error) {
        throw options.userResponse;
      }
      if (options.userResponse) {
        // Clone to allow reading multiple times
        const cloned = options.userResponse.clone();
        const data = await cloned.json();
        return new Response(JSON.stringify(data), {
          status: options.userResponse.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Default response
      const userPayload = { id: 'user-1', email: 'staff@example.com' };
      return new Response(JSON.stringify(userPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/profiles')) {
      if (options.profileResponse instanceof Error) {
        throw options.profileResponse;
      }
      if (options.profileResponse) {
        const cloned = options.profileResponse.clone();
        const data = await cloned.json();
        return new Response(JSON.stringify(data), {
          status: options.profileResponse.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const profilePayload = [
        {
          id: 'user-1',
          email: 'staff@example.com',
          role: 'admin',
          created_at: '2026-01-01T00:00:00Z',
        },
      ];
      return new Response(JSON.stringify(profilePayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/evaluations')) {
      if (options.evaluationsResponse instanceof Error) {
        throw options.evaluationsResponse;
      }
      if (options.evaluationsResponse) {
        const cloned = options.evaluationsResponse.clone();
        const data = await cloned.json();
        return new Response(JSON.stringify(data), {
          status: options.evaluationsResponse.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(sampleEvaluations), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

describe('GET /api/v1/evaluations', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 when Authorization header is missing or malformed', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missingRes = await apiApp.request('/api/v1/evaluations', {}, testEnv);
    expect(missingRes.status).toBe(401);

    await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Basic abc123' } },
      testEnv,
    );
    expect(missingRes.status).toBe(401);

    const emptyTokenRes = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer   ' } },
      testEnv,
    );
    expect(emptyTokenRes.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 401 when Supabase rejects the Bearer token', async () => {
    mockSupabaseResponses({
      userResponse: new Response(JSON.stringify({ msg: 'Invalid JWT' }), { status: 401 }),
    });

    const res = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer bad-token' } },
      testEnv,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('returns 403 when caller is not an admin', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'interviewer@example.com',
            role: 'interviewer',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
  });

  it('returns 500 when Supabase env configuration is missing', async () => {
    const res = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      {},
    );
    expect(res.status).toBe(500);
  });

  it('returns 502 when upstream evaluations PostgREST HTTP fails and 500 on network error', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
      evaluationsResponse: new Response(JSON.stringify({ message: 'DB error' }), { status: 500 }),
    });

    const httpFailRes = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(httpFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
      evaluationsResponse: new Error('network down'),
    });

    const networkFailRes = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(networkFailRes.status).toBe(500);
  });

  it('returns 400 when limit is not a valid number', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/v1/evaluations?limit=abc',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid limit parameter' });
  });

  it('returns 400 when limit is out of bounds (0 or > 100)', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });
    const zeroRes = await apiApp.request(
      '/api/v1/evaluations?limit=0',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(zeroRes.status).toBe(400);

    const overRes = await apiApp.request(
      '/api/v1/evaluations?limit=101',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(overRes.status).toBe(400);
  });

  it('returns 200 with evaluations, has_more, Cache-Control: private, no-store, and Server-Timing', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const serverTiming = res.headers.get('Server-Timing') ?? '';
    expect(serverTiming).toContain('auth_verify;dur=');
    expect(serverTiming).toContain('db_evaluations;dur=');
    expect(serverTiming).toContain('total;dur=');

    const body = await res.json();
    expect(body).toEqual({ evaluations: sampleEvaluations, has_more: false });
  });

  it('computes has_more correctly when limit + 1 rows returned', async () => {
    // Add one more evaluation to simulate having more
    const moreEvaluations = Array.from({ length: 51 }, (_, i) => ({
      ...sampleEvaluations[0],
      id: `eval-${i}`,
    }));

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
      evaluationsResponse: new Response(JSON.stringify(moreEvaluations), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    const res = await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.has_more).toBe(true);
    expect(body.evaluations.length).toBe(50); // Default limit
  });

  it('uses default limit of 50 when no limit specified', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    await apiApp.request(
      '/api/v1/evaluations',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );

    const evaluationsCall = fetchSpy.mock.calls.find((call) =>
      String(call[0]).includes('/rest/v1/evaluations'),
    );
    expect(evaluationsCall).toBeDefined();
    const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
    expect(queryUrl).toContain('limit=51'); // limit + 1 for has_more check
    expect(queryUrl).toContain('offset=0');
  });

  it('uses provided limit parameter', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    await apiApp.request(
      '/api/v1/evaluations?limit=25',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );

    const evaluationsCall = fetchSpy.mock.calls.find((call) =>
      String(call[0]).includes('/rest/v1/evaluations'),
    );
    expect(evaluationsCall).toBeDefined();
    const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
    expect(queryUrl).toContain('limit=26'); // limit + 1
  });

  it('applies offset parameter when provided', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'admin@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    await apiApp.request(
      '/api/v1/evaluations?offset=50',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );

    const evaluationsCall = fetchSpy.mock.calls.find((call) =>
      String(call[0]).includes('/rest/v1/evaluations'),
    );
    expect(evaluationsCall).toBeDefined();
    const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
    expect(queryUrl).toContain('limit=51');
    expect(queryUrl).toContain('offset=50');
  });
});
