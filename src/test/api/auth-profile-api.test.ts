import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

describe('GET /api/v1/auth/profile', () => {
  let jwks: SyntheticJwksFixture;
  let testEnv: WorkerApiEnv;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('auth-profile-kid');
    testEnv = {
      SUPABASE_URL: jwks.supabaseUrl,
      SUPABASE_ANON_KEY: 'test-anon-key',
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockSupabaseResponses(options: {
    profileResponse?: Response | Error;
    email?: string;
  }) {
    const email = options.email ?? 'user@example.com';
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
                email,
                role: 'candidate',
                created_at: '2026-01-01T00:00:00Z',
                email_confirmed_at: '2026-01-01T00:00:00Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  }

  it('returns 401 when Authorization header is missing or malformed', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const missingRes = await apiApp.request('/api/v1/auth/profile', {}, testEnv);
    expect(missingRes.status).toBe(401);

    const malformedRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Basic abc123' } },
      testEnv
    );
    expect(malformedRes.status).toBe(401);

    const emptyTokenRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer   ' } },
      testEnv
    );
    expect(emptyTokenRes.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 401 when Bearer JWT is malformed or expired', async () => {
    mockSupabaseResponses({});

    const badRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: 'Bearer not-a-jwt' } },
      testEnv
    );
    expect(badRes.status).toBe(401);
    expect(badRes.headers.get('WWW-Authenticate')).toBe('Bearer');

    const expiredAuth = await jwks.signBearerToken({
      sub: 'user-1',
      email: 'user@example.com',
      exp: '1s',
    });
    await new Promise((r) => setTimeout(r, 1100));

    const expiredRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: expiredAuth } },
      testEnv
    );
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('returns 500 when Supabase env configuration is missing', async () => {
    const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'user@example.com' });
    const res = await apiApp.request('/api/v1/auth/profile', { headers: { Authorization: auth } }, {});
    expect(res.status).toBe(500);
  });

  it('fails closed with 502 on profile PostgREST HTTP failure and 500 on network error', async () => {
    const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'user@example.com' });

    mockSupabaseResponses({
      profileResponse: new Response(JSON.stringify({ message: 'DB error' }), { status: 500 }),
    });
    const httpFailRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: auth } },
      testEnv
    );
    expect(httpFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseResponses({ profileResponse: new Error('network down') });
    const networkFailRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: auth } },
      testEnv
    );
    expect(networkFailRes.status).toBe(500);
  });

  it('fails closed with 403 when profile row is missing or role is invalid', async () => {
    const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'user@example.com' });

    mockSupabaseResponses({
      profileResponse: new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    const emptyRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: auth } },
      testEnv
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
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    });
    const badRoleRes = await apiApp.request(
      '/api/v1/auth/profile',
      { headers: { Authorization: auth } },
      testEnv
    );
    expect(badRoleRes.status).toBe(403);
  });

  it.each([
    {
      role: 'admin',
      expectedCapabilities: { canGrade: true, canManageQuestions: true, canManageRubrics: true, canManageRoles: true },
    },
    {
      role: 'interviewer',
      expectedCapabilities: { canGrade: true, canManageQuestions: false, canManageRubrics: false, canManageRoles: false },
    },
    {
      role: 'candidate',
      expectedCapabilities: { canGrade: false, canManageQuestions: false, canManageRubrics: false, canManageRoles: false },
    },
  ])(
    'returns 200, Cache-Control: no-store, and exact capabilities for $role',
    async ({ role, expectedCapabilities }) => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'user@example.com' });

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
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      });

      const res = await apiApp.request(
        '/api/v1/auth/profile',
        { headers: { Authorization: auth } },
        testEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const serverTiming = res.headers.get('Server-Timing') ?? '';
      expect(serverTiming).toContain('auth_verify;dur=');
      expect(serverTiming).toContain('total;dur=');

      expect(await res.json()).toEqual({
        user: { id: 'user-1', email: 'user@example.com' },
        profile: {
          id: 'user-1',
          email: 'user@example.com',
          role,
          created_at: '2026-01-01T00:00:00Z',
          email_confirmed_at: '2026-01-01T00:00:00Z',
        },
        capabilities: expectedCapabilities,
      });
    }
  );
});