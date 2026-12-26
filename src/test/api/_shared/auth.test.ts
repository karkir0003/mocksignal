import { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeCapabilities,
  requireAuth,
  verifyBearerAuth,
  type WorkerHonoEnv,
} from '../../../../functions/api/_shared/auth';
import { apiApp } from '../../../../functions/api/app';
import type { WorkerApiEnv } from '../../../../functions/api/_shared/env';

const SUPABASE_URL = 'https://example.supabase.co';
const JWKS_URL = `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`;

const env = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY: 'anon-key',
} as unknown as WorkerApiEnv;

describe('auth (P-256 / ES256 JWKS)', () => {
  let privateKey: CryptoKey;
  let publicJwk: JWK;
  let otherPrivateKey: CryptoKey;

  beforeAll(async () => {
    const primary = await generateKeyPair('ES256', { crv: 'P-256' });
    privateKey = primary.privateKey;
    publicJwk = await exportJWK(primary.publicKey);
    publicJwk.kid = 'p256-test-key-1';
    publicJwk.alg = 'ES256';
    publicJwk.use = 'sig';

    const secondary = await generateKeyPair('ES256', { crv: 'P-256' });
    otherPrivateKey = secondary.privateKey;
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function signToken(
    key: CryptoKey,
    overrides: {
      sub?: string;
      email?: string;
      aud?: string;
      iss?: string;
      exp?: string | number;
      kid?: string;
    } = {}
  ) {
    const builder = new SignJWT({ email: overrides.email ?? 'user@example.com' })
      .setProtectedHeader({ alg: 'ES256', kid: overrides.kid ?? 'p256-test-key-1' })
      .setSubject(overrides.sub ?? 'user-123')
      .setAudience(overrides.aud ?? 'authenticated')
      .setIssuer(overrides.iss ?? `${SUPABASE_URL}/auth/v1`)
      .setIssuedAt();

    if (overrides.exp !== undefined) {
      builder.setExpirationTime(overrides.exp);
    } else {
      builder.setExpirationTime('15m');
    }

    return builder.sign(key);
  }

  function mockFetchRoutes(handlers: {
    profiles?: (url: string, init?: RequestInit) => Response | Promise<Response>;
  }) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url === JWKS_URL) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.startsWith(`${SUPABASE_URL}/rest/v1/profiles`)) {
        if (handlers.profiles) {
          return handlers.profiles(url, init);
        }
        return new Response(
          JSON.stringify([
            {
              id: 'user-123',
              email: 'Profile@Example.com',
              role: 'interviewer',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('computes tiered role capabilities', () => {
    expect(computeCapabilities('admin')).toEqual({
      canGrade: true,
      canManageQuestions: true,
      canManageRubrics: true,
      canManageRoles: true,
    });
    expect(computeCapabilities('interviewer')).toEqual({
      canGrade: true,
      canManageQuestions: false,
      canManageRubrics: false,
      canManageRoles: false,
    });
    expect(computeCapabilities('candidate')).toEqual({
      canGrade: false,
      canManageQuestions: false,
      canManageRubrics: false,
      canManageRoles: false,
    });
  });

  it('rejects missing or non-Bearer Authorization headers with 401', async () => {
    const res1 = await verifyBearerAuth(new Request('https://api.local/test'), env);
    expect(res1).toEqual({
      ok: false,
      status: 401,
      error: 'Missing or invalid Authorization header',
    });

    const res2 = await verifyBearerAuth(
      new Request('https://api.local/test', { headers: { Authorization: 'Bearer ' } }),
      env
    );
    expect(res2).toEqual({
      ok: false,
      status: 401,
      error: 'Missing or invalid Authorization header',
    });
  });

  it('verifies a P-256 JWT via JWKS and loads the caller profile without /auth/v1/user', async () => {
    const fetchMock = mockFetchRoutes({});
    const token = await signToken(privateKey, { sub: 'user-123', email: 'jwt@example.com' });

    const result = await verifyBearerAuth(
      new Request('https://api.local/test', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.context.token).toBe(token);
    expect(result.context.user).toEqual({ id: 'user-123', email: 'jwt@example.com' });
    expect(result.context.profile.role).toBe('interviewer');
    expect(result.context.capabilities.canGrade).toBe(true);

    const calledUrls = fetchMock.mock.calls.map(([req]) => String(req));
    expect(calledUrls.some((u) => u.includes('/auth/v1/user'))).toBe(false);
    expect(calledUrls).toContain(JWKS_URL);
  });

  it('rejects tokens signed by an untrusted P-256 key, wrong issuer, wrong audience, or expired', async () => {
    mockFetchRoutes({});

    const wrongKeyToken = await signToken(otherPrivateKey);
    const wrongIssToken = await signToken(privateKey, { iss: 'https://evil.example/auth/v1' });
    const wrongAudToken = await signToken(privateKey, { aud: 'anon' });
    const expiredToken = await signToken(privateKey, { exp: '1s' });
    await new Promise((r) => setTimeout(r, 1100));

    for (const token of [wrongKeyToken, wrongIssToken, wrongAudToken, expiredToken]) {
      const res = await verifyBearerAuth(
        new Request('https://api.local/test', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        env
      );
      expect(res).toEqual({
        ok: false,
        status: 401,
        error: 'Unauthorized: Invalid authentication token',
      });
    }
  });

  it('returns 403 when profile is missing or role is invalid, and 502 on profile fetch error', async () => {
    const token = await signToken(privateKey);

    mockFetchRoutes({
      profiles: () => new Response('[]', { status: 200 }),
    });
    expect(
      await verifyBearerAuth(
        new Request('https://api.local/test', { headers: { Authorization: `Bearer ${token}` } }),
        env
      )
    ).toMatchObject({ ok: false, status: 403 });

    mockFetchRoutes({
      profiles: () =>
        new Response(JSON.stringify([{ id: 'user-123', email: 'a@b.com', role: 'superuser' }]), {
          status: 200,
        }),
    });
    expect(
      await verifyBearerAuth(
        new Request('https://api.local/test', { headers: { Authorization: `Bearer ${token}` } }),
        env
      )
    ).toMatchObject({ ok: false, status: 403 });

    mockFetchRoutes({
      profiles: () => new Response('boom', { status: 500 }),
    });
    expect(
      await verifyBearerAuth(
        new Request('https://api.local/test', { headers: { Authorization: `Bearer ${token}` } }),
        env
      )
    ).toMatchObject({ ok: false, status: 502 });
  });

  it('blocks users without a verified email from every endpoint that is not public', async () => {
    const publicRoutes = [
      'GET /api/v1/health',
      'GET /api/v1/scorecards/:token',
      'GET /api/v1/rubrics/:interview_type_id',
    ];
    // Middleware is registered as ALL, so what remains are the endpoints themselves
    const endpoints = apiApp.routes.filter((route) => route.method !== 'ALL');
    const protectedEndpoints = endpoints.filter(
      ({ method, path }) => !publicRoutes.includes(`${method} ${path}`)
    );
    expect(endpoints.length - protectedEndpoints.length).toBe(publicRoutes.length);

    const unverifiedAdmin = { id: 'user-123', email: 'a@b.com', role: 'admin', email_confirmed_at: null };
    mockFetchRoutes({
      profiles: () => new Response(JSON.stringify([unverifiedAdmin]), { status: 200 }),
    });
    const headers = { Authorization: `Bearer ${await signToken(privateKey)}` };

    for (const { method, path } of protectedEndpoints) {
      const res = await apiApp.request(path, { method, headers }, env);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json(), `${method} ${path}`).toEqual({
        error: 'Forbidden: a verified email is required',
      });
    }
  });

  it('requireAuth sets WWW-Authenticate on 401 and populates c.var.auth on success', async () => {
    mockFetchRoutes({});
    const app = new Hono<WorkerHonoEnv>();
    app.use('/protected', requireAuth);
    app.get('/protected', (c) => c.json({ sub: c.get('auth').user.id }));

    const unauth = await app.request('/protected', {}, env);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('WWW-Authenticate')).toBe('Bearer');

    const token = await signToken(privateKey, { sub: 'admin-1' });
    const authed = await app.request(
      '/protected',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(authed.status).toBe(200);
    expect(await authed.json()).toEqual({ sub: 'admin-1' });
  });
});