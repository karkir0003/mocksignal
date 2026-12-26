import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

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

describe('evaluations API', () => {
  let jwks: SyntheticJwksFixture;
  let testEnv: WorkerApiEnv;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('evaluations-kid');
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
    submitRpcResponse?: Response | Error;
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
            email_confirmed_at: '2026-01-01T00:00:00Z',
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

      if (url.includes('/rest/v1/rpc/submit_evaluation')) {
        if (options.submitRpcResponse instanceof Error) {
          throw options.submitRpcResponse;
        }
        if (options.submitRpcResponse) {
          const cloned = options.submitRpcResponse.clone();
          const data = await cloned.json();
          return new Response(JSON.stringify(data), {
            status: options.submitRpcResponse.status,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            evaluation_id: 'eval-new-1',
            public_token: 'tok-new-1',
            candidate_id: 'cand-new-1',
            question_id: 'q-new-1',
            question_created: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  }

  describe('GET /api/v1/evaluations', () => {
    it('returns 401 when Authorization header is missing or malformed', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const missingRes = await apiApp.request('/api/v1/evaluations', {}, testEnv);
      expect(missingRes.status).toBe(401);

      const malformedRes = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: 'Basic abc123' } },
        testEnv,
      );
      expect(malformedRes.status).toBe(401);

      const emptyTokenRes = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: 'Bearer   ' } },
        testEnv,
      );
      expect(emptyTokenRes.status).toBe(401);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('returns 401 when Bearer token is invalid or expired', async () => {
      mockSupabaseResponses({});

      const badRes = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: 'Bearer bad-token' } },
        testEnv,
      );
      expect(badRes.status).toBe(401);
      expect(badRes.headers.get('WWW-Authenticate')).toBe('Bearer');

      const expiredAuth = await jwks.signBearerToken({
        sub: 'user-1',
        email: 'staff@example.com',
        exp: '1s',
      });
      await new Promise((r) => setTimeout(r, 1100));

      const expiredRes = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: expiredAuth } },
        testEnv,
      );
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.headers.get('WWW-Authenticate')).toBe('Bearer');
    });

    it('returns 403 when caller is a candidate without querying evaluations', async () => {
      const auth = await jwks.signBearerToken({
        sub: 'cand-user-1',
        email: 'candidate@example.com',
      });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'cand-user-1',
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
        '/api/v1/evaluations',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Forbidden' });
      expect(
        fetchSpy.mock.calls.some((call) => String(call[0]).includes('/rest/v1/evaluations')),
      ).toBe(false);
    });

    it('allows interviewer and scopes query to their own profile.id', async () => {
      const auth = await jwks.signBearerToken({
        sub: 'interviewer-42',
        email: 'interviewer@example.com',
      });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'interviewer-42',
              email: 'interviewer@example.com',
              role: 'interviewer',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/evaluations?interviewer_id=someone-else',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');

      const evaluationsCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rest/v1/evaluations'),
      );
      expect(evaluationsCall).toBeDefined();
      const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
      expect(queryUrl).toContain('interviewer_id=eq.interviewer-42');
      expect(queryUrl).not.toContain('someone-else');
    });

    it('does not filter by interviewer_id for admin', async () => {
      const auth = await jwks.signBearerToken({
        sub: 'admin-1',
        email: 'admin@example.com',
      });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'admin-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(res.status).toBe(200);

      const evaluationsCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rest/v1/evaluations'),
      );
      expect(evaluationsCall).toBeDefined();
      const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
      expect(queryUrl).not.toContain('interviewer_id=');
    });

    it('returns 500 when Supabase env configuration is missing', async () => {
      const auth = await jwks.signBearerToken({
        sub: 'user-1',
        email: 'admin@example.com',
      });
      const res = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: auth } },
        {},
      );
      expect(res.status).toBe(500);
    });

    it('returns 502 when upstream evaluations PostgREST HTTP fails and 500 on network error', async () => {
      const auth = await jwks.signBearerToken({
        sub: 'user-1',
        email: 'admin@example.com',
      });

      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
        evaluationsResponse: new Response(JSON.stringify({ message: 'DB error' }), { status: 500 }),
      });

      const httpFailRes = await apiApp.request(
        '/api/v1/evaluations',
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
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
        evaluationsResponse: new Error('network down'),
      });

      const networkFailRes = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(networkFailRes.status).toBe(500);
    });

    it('returns 400 when limit is not a valid number', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/evaluations?limit=abc',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid limit parameter' });
    });

    it('returns 400 when limit is out of bounds (0 or > 100)', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });
      const zeroRes = await apiApp.request(
        '/api/v1/evaluations?limit=0',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(zeroRes.status).toBe(400);

      const overRes = await apiApp.request(
        '/api/v1/evaluations?limit=101',
        { headers: { Authorization: auth } },
        testEnv,
      );
      expect(overRes.status).toBe(400);
    });

    it('returns 200 with evaluations, has_more, Cache-Control: private, no-store, and Server-Timing', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      const res = await apiApp.request(
        '/api/v1/evaluations',
        { headers: { Authorization: auth } },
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
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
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
              email_confirmed_at: '2026-01-01T00:00:00Z',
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
        { headers: { Authorization: auth } },
        testEnv,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.has_more).toBe(true);
      expect(body.evaluations.length).toBe(50);
    });

    it('uses default limit of 50 when no limit specified', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      await apiApp.request('/api/v1/evaluations', { headers: { Authorization: auth } }, testEnv);

      const evaluationsCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rest/v1/evaluations'),
      );
      expect(evaluationsCall).toBeDefined();
      const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
      expect(queryUrl).toContain('limit=51');
      expect(queryUrl).toContain('offset=0');
    });

    it('uses provided limit parameter', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      await apiApp.request(
        '/api/v1/evaluations?limit=25',
        { headers: { Authorization: auth } },
        testEnv,
      );

      const evaluationsCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rest/v1/evaluations'),
      );
      expect(evaluationsCall).toBeDefined();
      const queryUrl = decodeURIComponent(String(evaluationsCall?.[0]));
      expect(queryUrl).toContain('limit=26');
    });

    it('applies offset parameter when provided', async () => {
      const auth = await jwks.signBearerToken({ sub: 'user-1', email: 'admin@example.com' });
      const fetchSpy = mockSupabaseResponses({
        profileResponse: new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: 'admin@example.com',
              role: 'admin',
              created_at: '2026-01-01T00:00:00Z',
              email_confirmed_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      });

      await apiApp.request(
        '/api/v1/evaluations?offset=50',
        { headers: { Authorization: auth } },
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

  describe('POST /api/v1/evaluations', () => {
    const validPayload = {
      candidate_email: '  Alex.Rivera@Example.COM ',
      candidate_name: '  Alex Rivera  ',
      interview_type_id: '11111111-1111-4111-8111-111111111111',
      question_id: null,
      question_title: '  Rate Limiter  ',
      save_question_to_bank: true,
      hireability: 'Hire',
      overall_feedback: '  Strong fundamentals and clear communication.  ',
      interviewed_at: '2026-12-18',
      scores: [
        { criterion_key: 'optimality', score: 4, justification: '  Good approach  ' },
        { criterion_key: 'communication', score: 5 },
      ],
    };

    async function postJson(
      body: unknown,
      role: 'admin' | 'interviewer' | 'candidate' = 'admin',
      env: WorkerApiEnv = testEnv,
    ) {
      const auth = await jwks.signBearerToken({
        sub: 'user-1',
        email: `${role}@example.com`,
      });
      return apiApp.request(
        '/api/v1/evaluations',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        },
        env,
      );
    }

    function profileWithRole(role: 'admin' | 'interviewer' | 'candidate') {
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
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    it('returns 401 when Authorization header is missing', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const res = await apiApp.request(
        '/api/v1/evaluations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validPayload),
        },
        testEnv,
      );
      expect(res.status).toBe(401);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('returns 403 for candidate without invoking submit_evaluation RPC', async () => {
      const fetchSpy = mockSupabaseResponses({
        profileResponse: profileWithRole('candidate'),
      });

      const res = await postJson(validPayload, 'candidate');
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Forbidden' });
      expect(
        fetchSpy.mock.calls.some((call) => String(call[0]).includes('/rpc/submit_evaluation')),
      ).toBe(false);
    });

    it('returns 201 for admin and forwards normalized payload to submit_evaluation RPC', async () => {
      const fetchSpy = mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
      });

      const res = await postJson(validPayload, 'admin');
      expect(res.status).toBe(201);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing') ?? '').toContain('db_submit_evaluation;dur=');
      expect(await res.json()).toEqual({
        evaluation_id: 'eval-new-1',
        public_token: 'tok-new-1',
        candidate_id: 'cand-new-1',
        question_id: 'q-new-1',
        question_created: true,
      });

      const rpcCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rest/v1/rpc/submit_evaluation'),
      );
      expect(rpcCall).toBeDefined();
      const sentInit = rpcCall?.[1] as RequestInit;
      expect(sentInit.method).toBe('POST');
      expect(JSON.parse(String(sentInit.body))).toEqual({
        p_candidate_email: 'alex.rivera@example.com',
        p_candidate_name: 'Alex Rivera',
        p_interview_type_id: '11111111-1111-4111-8111-111111111111',
        p_question_id: null,
        p_question_title: 'Rate Limiter',
        p_save_question_to_bank: true,
        p_hireability: 'Hire',
        p_overall_feedback: 'Strong fundamentals and clear communication.',
        p_interviewed_at: '2026-12-18',
        p_scores: [
          { criterion_key: 'optimality', score: 4, justification: 'Good approach' },
          { criterion_key: 'communication', score: 5, justification: '' },
        ],
      });
    });

    it('allows interviewer role to submit evaluations with an existing question_id', async () => {
      mockSupabaseResponses({
        profileResponse: profileWithRole('interviewer'),
      });

      const res = await postJson(
        {
          ...validPayload,
          question_id: '22222222-2222-4222-8222-222222222222',
          question_title: null,
          save_question_to_bank: false,
        },
        'interviewer',
      );
      expect(res.status).toBe(201);
    });

    it('allows interviewer to submit a custom question without saving it to the bank', async () => {
      const fetchSpy = mockSupabaseResponses({ profileResponse: profileWithRole('interviewer') });

      const res = await postJson(
        { ...validPayload, question_title: 'Custom Prompt', save_question_to_bank: false },
        'interviewer',
      );
      expect(res.status).toBe(201);

      const rpcCall = fetchSpy.mock.calls.find((call) =>
        String(call[0]).includes('/rpc/submit_evaluation'),
      );
      expect(JSON.parse(String((rpcCall?.[1] as RequestInit).body))).toMatchObject({
        p_question_id: null,
        p_question_title: 'Custom Prompt',
        p_save_question_to_bank: false,
      });
    });

    it.each([
      [
        'saving a question to the bank',
        { save_question_to_bank: true },
        'Only admins can save questions to the question bank',
      ],
      [
        'grading themselves',
        { save_question_to_bank: false, candidate_email: ' Interviewer@Example.com ' },
        'You cannot submit an evaluation for yourself',
      ],
    ])('returns 403 for an interviewer %s', async (_label, overrides, error) => {
      const fetchSpy = mockSupabaseResponses({ profileResponse: profileWithRole('interviewer') });

      const res = await postJson({ ...validPayload, ...overrides }, 'interviewer');
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error });
      expect(
        fetchSpy.mock.calls.some((call) => String(call[0]).includes('/rpc/submit_evaluation')),
      ).toBe(false);
    });

    it('lets admins submit a test evaluation for themselves', async () => {
      mockSupabaseResponses({ profileResponse: profileWithRole('admin') });
      const res = await postJson({ ...validPayload, candidate_email: 'admin@example.com' });
      expect(res.status).toBe(201);
    });

    it('returns 400 on invalid JSON body', async () => {
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
      });

      const res = await postJson('{not valid json');
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid JSON body' });
    });

    it('returns 400 on invalid request payloads without calling RPC', async () => {
      const fetchSpy = mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
      });

      const invalidCases = [
        { ...validPayload, candidate_email: 'not-an-email' },
        { ...validPayload, interview_type_id: 'not-a-uuid' },
        { ...validPayload, question_id: null, question_title: '   ' },
        { ...validPayload, hireability: 'Maybe' },
        { ...validPayload, interviewed_at: '12/18/2026' },
        { ...validPayload, scores: [] },
        { ...validPayload, scores: [{ criterion_key: 'a', score: 3.5 }] },
        {
          ...validPayload,
          scores: [
            { criterion_key: 'a', score: 3 },
            { criterion_key: 'a', score: 4 },
          ],
        },
      ];

      for (const badBody of invalidCases) {
        const res = await postJson(badBody);
        expect(res.status).toBe(400);
      }

      expect(
        fetchSpy.mock.calls.some((call) => String(call[0]).includes('/rpc/submit_evaluation')),
      ).toBe(false);
    });

    it('returns 409 with guidance when the custom question is already in the bank', async () => {
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(
          JSON.stringify({ code: 'PT409', message: 'Question already exists in the question bank' }),
          { status: 409 },
        ),
      });
      const res = await postJson(validPayload);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error:
          'This question already exists in the question bank. Please select it from the dropdown.',
      });
    });

    it('does not report other upstream conflicts as a duplicate question', async () => {
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(JSON.stringify({ code: '23505', message: 'duplicate key' }), {
          status: 409,
        }),
      });
      expect((await postJson(validPayload)).status).toBe(502);
    });

    it('maps upstream RPC errors cleanly without leaking SQL details', async () => {
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(JSON.stringify({ message: 'internal sql error' }), {
          status: 400,
        }),
      });
      expect((await postJson(validPayload)).status).toBe(400);

      vi.restoreAllMocks();
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(JSON.stringify({ message: 'forbidden' }), {
          status: 403,
        }),
      });
      expect((await postJson(validPayload)).status).toBe(403);

      vi.restoreAllMocks();
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(JSON.stringify({ message: 'boom' }), {
          status: 500,
        }),
      });
      expect((await postJson(validPayload)).status).toBe(502);

      vi.restoreAllMocks();
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
        }),
      });
      expect((await postJson(validPayload)).status).toBe(502);

      vi.restoreAllMocks();
      mockSupabaseResponses({
        profileResponse: profileWithRole('admin'),
        submitRpcResponse: new Error('network failure'),
      });
      expect((await postJson(validPayload)).status).toBe(500);
    });
  });
});