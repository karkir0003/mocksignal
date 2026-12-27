import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const VALID_EVAL_ID = '00000000-0000-0000-0000-000000000101';
const VALID_PUBLIC_TOKEN = '00000000-0000-0000-0000-000000000201';

interface ReportsTestEnv extends WorkerApiEnv {
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

describe('POST /api/v1/reports', () => {
  let jwks: SyntheticJwksFixture;
  let baseEnv: ReportsTestEnv;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('reports-kid');
    baseEnv = {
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

  function mockReportDependencies(options: {
    role?: 'admin' | 'interviewer' | 'candidate';
    evalResponse?: Response | Error;
    resendResponse?: Response | Error;
  }) {
    const role = options.role ?? 'admin';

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
        return new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: `${role}@example.com`,
              role,
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/rest/v1/evaluations')) {
        if (options.evalResponse instanceof Error) {
          throw options.evalResponse;
        }
        return (
          options.evalResponse ??
          new Response(
            JSON.stringify([
              {
                id: VALID_EVAL_ID,
                public_token: VALID_PUBLIC_TOKEN,
                interview_type_name: 'LLD Coding',
                question_title: 'Splitwise',
                candidates: {
                  email: 'alex@example.com',
                  full_name: 'Alex Rivera',
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url === 'https://api.resend.com/emails') {
        if (options.resendResponse instanceof Error) {
          throw options.resendResponse;
        }
        return (
          options.resendResponse ??
          new Response(JSON.stringify({ id: 'email-123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  }

  it('rejects unauthenticated requests with 401 and WWW-Authenticate header', async () => {
    const res = await apiApp.request('/api/v1/reports', { method: 'POST' }, baseEnv);
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('rejects invalid Bearer tokens with 401 and WWW-Authenticate header', async () => {
    mockReportDependencies({ role: 'admin' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer invalid-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  });

  it('rejects candidate role with 403 before querying evaluations', async () => {
    const fetchSpy = mockReportDependencies({ role: 'candidate' });
    const auth = await jwks.signBearerToken({ email: 'candidate@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );

    expect(res.status).toBe(403);
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/rest/v1/evaluations'))
    ).toBe(false);
  });

  it.each([
    ['interviewer', 'eq.user-1'],
    ['admin', null],
  ] as const)('looks up the evaluation as %s with interviewer_id=%s', async (role, expected) => {
    const fetchSpy = mockReportDependencies({ role });
    const auth = await jwks.signBearerToken({ email: `${role}@example.com` });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );

    expect(res.status).toBe(200);
    const lookup = fetchSpy.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes('/rest/v1/evaluations'));
    expect(new URL(lookup!).searchParams.get('interviewer_id')).toBe(expected);
  });

  it('returns 404 without sending when an interviewer did not grade the evaluation', async () => {
    const fetchSpy = mockReportDependencies({
      role: 'interviewer',
      evalResponse: new Response('[]', { status: 200 }),
    });
    const auth = await jwks.signBearerToken({ email: 'interviewer@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      { ...baseEnv, RESEND_API_KEY: 'test-key' }
    );

    expect(res.status).toBe(404);
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('api.resend.com'))).toBe(false);
  });

  it('returns 400 on malformed JSON or missing/invalid evaluationId', async () => {
    mockReportDependencies({ role: 'admin' });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    const badJsonRes = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: '{invalid-json',
      },
      baseEnv
    );
    expect(badJsonRes.status).toBe(400);

    const invalidUuidRes = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: 'not-a-uuid' }),
      },
      baseEnv
    );
    expect(invalidUuidRes.status).toBe(400);
  });

  it('returns 404 when evaluation is not found and 502 on PostgREST error', async () => {
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    mockReportDependencies({
      role: 'admin',
      evalResponse: new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    const notFoundRes = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );
    expect(notFoundRes.status).toBe(404);

    vi.restoreAllMocks();
    mockReportDependencies({
      role: 'admin',
      evalResponse: new Response(JSON.stringify({ message: 'DB failure' }), { status: 500 }),
    });

    const dbErrRes = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );
    expect(dbErrRes.status).toBe(502);
  });

  it('returns 422 when evaluation record has no candidate email', async () => {
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    mockReportDependencies({
      role: 'admin',
      evalResponse: new Response(
        JSON.stringify([
          {
            id: VALID_EVAL_ID,
            public_token: VALID_PUBLIC_TOKEN,
            interview_type_name: 'LLD Coding',
            question_title: 'Splitwise',
            candidates: { email: '', full_name: 'No Email' },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );

    expect(res.status).toBe(422);
  });

  it.each(['admin', 'interviewer'])(
    'allows %s role to simulate report from DB record when RESEND_API_KEY is unset',
    async (role) => {
      mockReportDependencies({ role: role as 'admin' | 'interviewer' });
      const auth = await jwks.signBearerToken({ email: `${role}@example.com` });

      const res = await apiApp.request(
        '/api/v1/reports',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            evaluationId: VALID_EVAL_ID,
            // Client-supplied spoofed fields must be ignored in favor of DB data
            candidateEmail: 'attacker@evil.com',
            publicToken: '11111111-1111-1111-1111-111111111111',
          }),
        },
        baseEnv
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.simulated).toBe(true);
      expect(body.reportUrl).toContain(`/r/${VALID_PUBLIC_TOKEN}`);
      expect(body.reportUrl).not.toContain('11111111-1111-1111-1111-111111111111');

      const serverTiming = res.headers.get('Server-Timing') ?? '';
      expect(serverTiming).toContain('auth_verify;dur=');
      expect(serverTiming).toContain('db_evaluation;dur=');
      expect(serverTiming).toContain('total;dur=');
    }
  );

  it('uses DB recipient, HTML-escapes interpolated fields, sanitizes subject, and emits resend_send timing', async () => {
    const fetchSpy = mockReportDependencies({
      role: 'admin',
      evalResponse: new Response(
        JSON.stringify([
          {
            id: VALID_EVAL_ID,
            public_token: VALID_PUBLIC_TOKEN,
            interview_type_name: 'DSA & <System>\r\n',
            question_title: 'LRU <script>alert(1)</script>',
            candidates: {
              email: 'alex+1@example.com',
              full_name: '<img src=x onerror="alert(1)">Alex',
            },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      { ...baseEnv, RESEND_API_KEY: 're_test_key' }
    );

    expect(res.status).toBe(200);
    const serverTiming = res.headers.get('Server-Timing') ?? '';
    expect(serverTiming).toContain('resend_send;dur=');

    const resendCall = fetchSpy.mock.calls.find(([url]) => url === 'https://api.resend.com/emails');
    expect(resendCall).toBeDefined();
    const sentPayload = JSON.parse(String(resendCall?.[1]?.body));

    expect(sentPayload.to).toEqual(['alex+1@example.com']);
    expect(sentPayload.subject).not.toMatch(/[\r\n]/);
    // Tips support MockSignal, not the interviewer
    expect(sentPayload.html).not.toContain('care put into each evaluation');
    expect(sentPayload.html).not.toContain('<script>');
    expect(sentPayload.html).not.toContain('<img src=x');
    expect(sentPayload.html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;Alex');
    expect(sentPayload.html).toContain('LRU &lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('returns generic 502 error when Resend API rejects the request', async () => {
    mockReportDependencies({
      role: 'admin',
      resendResponse: new Response('Internal Resend token abc leaked', { status: 500 }),
    });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      { ...baseEnv, RESEND_API_KEY: 're_test_key' }
    );

    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: 'Failed to dispatch feedback email' });
  });

  it('logs Resend status and error name/message without recipient or raw body', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockReportDependencies({
      role: 'admin',
      resendResponse: new Response(
        JSON.stringify({ statusCode: 422, name: 'validation_error', message: 'Invalid `from` field' }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      ),
    });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      { ...baseEnv, RESEND_API_KEY: 're_test_key' }
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Failed to dispatch feedback email' });
    expect(consoleErrorSpy).toHaveBeenCalledWith({
      event: 'resend_error',
      status: 422,
      name: 'validation_error',
      message: 'Invalid `from` field',
    });
    const logged = JSON.stringify(consoleErrorSpy.mock.calls);
    expect(logged).not.toContain('@');
    expect(logged).not.toContain('re_test_key');
  });

  it('does not log a non-JSON Resend body', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockReportDependencies({
      role: 'admin',
      resendResponse: new Response('Internal Resend token abc leaked', { status: 500 }),
    });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      { ...baseEnv, RESEND_API_KEY: 're_test_key' }
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith({
      event: 'resend_error',
      status: 500,
      name: null,
      message: null,
    });
    expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain('abc leaked');
  });

  it('logs a structured api_error when report processing throws', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockReportDependencies({ role: 'admin', evalResponse: new Error('socket hang up') });
    const auth = await jwks.signBearerToken({ email: 'admin@example.com' });

    const res = await apiApp.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluationId: VALID_EVAL_ID }),
      },
      baseEnv
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to process feedback report request' });
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'api_error',
        scope: 'reports.send',
        method: 'POST',
        route: '/api/v1/reports',
        error: expect.objectContaining({ message: 'socket hang up' }),
      })
    );
  });
});