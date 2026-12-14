import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

function mockSupabaseResponses(options: {
  userResponse?: Response | Error;
  profileResponse?: Response | Error;
}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.endsWith('/auth/v1/user')) {
      if (options.userResponse instanceof Error) {
        throw options.userResponse;
      }
      return (
        options.userResponse ??
        new Response(JSON.stringify({ id: 'user-1', email: 'user@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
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
              email: 'user@example.com',
              role: 'candidate',
              created_at: '2026-01-01T00:00:00Z',
            },
          ]),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

describe('GET /api/v1/auth/profile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 when Authorization header is missing or malformed', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missingRes = await apiApp.request('/api/v1/auth/profile', {}, testEnv);
    expect(missingRes.status).toBe(401);

    const malformedRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Basic abc123' } },
      testEnv,
    );
    expect(malformedRes.status).toBe(401);

    const emptyTokenRes = await apiApp.request(
      '/api/v1/auth/profile',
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
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer bad-token' } },
      testEnv,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('returns 502 when upstream Supabase Auth service returns a 5xx outage and 403 when auth rejects account with 403', async () => {
    mockSupabaseResponses({
      userResponse: new Response('Service Unavailable', { status: 503 }),
    });

    const outageRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(outageRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseResponses({
      userResponse: new Response(JSON.stringify({ msg: 'User is banned' }), { status: 403 }),
    });

    const forbiddenRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer banned-user-token' } },
      testEnv,
    );
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.headers.get('WWW-Authenticate')).toBeNull();
  });

  it('returns 500 when Supabase env configuration is missing', async () => {
    const res = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      {},
    );
    expect(res.status).toBe(500);
  });

  it('fails closed with 502 on profile PostgREST HTTP failure and 500 on network error', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(JSON.stringify({ message: 'DB error' }), { status: 500 }),
    });

    const httpFailRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(httpFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseResponses({
      profileResponse: new Error('network down'),
    });

    const networkFailRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(networkFailRes.status).toBe(500);
  });

  it('fails closed with 403 when profile row is missing or role is invalid', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    const emptyRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(emptyRes.status).toBe(403);

    vi.restoreAllMocks();
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'user@example.com',
            role: 'superuser',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    });

    const badRoleRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer valid-token' } },
      testEnv,
    );
    expect(badRoleRes.status).toBe(403);
  });

  it.each([
    {
      role: 'admin',
      expectedCapabilities: {
        canGrade: true,
        canManageQuestions: true,
        canManageRubrics: true,
      },
    },
    {
      role: 'interviewer',
      expectedCapabilities: {
        canGrade: true,
        canManageQuestions: false,
        canManageRubrics: false,
      },
    },
    {
      role: 'candidate',
      expectedCapabilities: {
        canGrade: false,
        canManageQuestions: false,
        canManageRubrics: false,
      },
    },
  ])(
    'returns 200, Cache-Control: no-store, and exact capabilities for $role',
    async ({ role, expectedCapabilities }) => {
      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'user@example.com',
              role,
              created_at: '2026-01-01T00:00:00Z',
            },
          ]),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/auth/profile',
        { headers: { Authorization: 'Bearer valid-token' } },
        testEnv,
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const serverTiming = res.headers.get('Server-Timing') ?? '';
      expect(serverTiming).toContain('auth_verify;dur=');
      expect(serverTiming).toContain('total;dur=');

      const body = await res.json();
      expect(body).toEqual({
        user: { id: 'user-1', email: 'user@example.com' },
        profile: {
          id: 'user-1',
          email: 'user@example.com',
          role,
          created_at: '2026-01-01T00:00:00Z',
        },
        capabilities: expectedCapabilities,
      });
    },
  );
});

describe('POST /api/send-report auth tiering', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const validReportPayload = {
    candidateEmail: 'candidate@example.com',
    candidateName: 'Candidate',
    interviewTypeName: 'Low-Level Design',
    questionTitle: 'Design Splitwise',
    publicToken: 'pub-token-abc',
  };

  it('rejects candidate role with 403', async () => {
    mockSupabaseResponses({
      profileResponse: new Response(
        JSON.stringify([
          {
            id: 'user-1',
            email: 'candidate@example.com',
            role: 'candidate',
            created_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const res = await apiApp.request(
      '/api/send-report',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer candidate-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(validReportPayload),
      },
      testEnv,
    );

    expect(res.status).toBe(403);
  });

  it.each(['admin', 'interviewer'])(
    'allows %s role to send a simulated report when RESEND_API_KEY is unset',
    async (role) => {
      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: `${role}@example.com`,
              role,
              created_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/send-report',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${role}-token`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(validReportPayload),
        },
        testEnv,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.simulated).toBe(true);
    },
  );

  it('returns 400 on malformed JSON body', async () => {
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
      '/api/send-report',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-token',
          'Content-Type': 'application/json',
        },
        body: '{invalid-json',
      },
      testEnv,
    );

    expect(res.status).toBe(400);
  });
});
