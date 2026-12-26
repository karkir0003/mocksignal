import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

const VALID_TYPE_ID = '7eecf9e2-0ce0-4f13-8fd1-67013b0b7355';
const VALID_CRITERION_ID = '33333333-3333-4333-8333-333333333333';

const sampleCriteria = [
  {
    id: 'crit-1',
    interview_type_id: VALID_TYPE_ID,
    criterion_key: 'domain_modeling',
    label: 'Domain Modeling & Interfaces',
    scale_descriptions: { '4': { description: 'Clean domain boundaries' } },
    display_order: 1,
    is_active: true,
  },
  {
    id: 'crit-legacy',
    interview_type_id: VALID_TYPE_ID,
    criterion_key: 'optimality',
    label: 'Optimality of solution',
    scale_descriptions: { '4': 'Legacy inactive criterion' },
    display_order: 2,
    is_active: false,
  },
];

const validScaleDescriptions = {
  '1': 'Unable to structure core entities.',
  '2': { description: 'Basic nouns identified, weak relationships.' },
  '3': { description: 'Solid model with minor gaps.', example: 'Uses clear DTOs.' },
  '4': { description: 'Clean domain boundaries.', example: 'Separates state from I/O.' },
  '5': {
    description: 'Exceptional extensibility and invariants.',
    example: 'Justifies trade-offs proactively.',
  },
};

describe('rubrics API', () => {
  let jwks: SyntheticJwksFixture;
  let testEnv: WorkerApiEnv;

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('rubrics-kid');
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

  function stubRubricFetch(
    role: 'admin' | 'interviewer' | 'candidate',
    patchHandler?: (url: string, init?: RequestInit) => Response | Promise<Response>
  ) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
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

      if (url.includes('/rest/v1/rubric_criteria') && init?.method === 'PATCH' && patchHandler) {
        return patchHandler(url, init);
      }

      return new Response('Unexpected fetch URL', { status: 500 });
    });
  }

  describe('GET /api/v1/rubrics/:interview_type_id', () => {
    it('returns 400 when interview_type_id is not a valid UUID', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const res = await apiApp.request('/api/v1/rubrics/not-a-uuid', {}, testEnv);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid interview type ID' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('returns 500 when Supabase env configuration is missing', async () => {
      const res = await apiApp.request(`/api/v1/rubrics/${VALID_TYPE_ID}`, {}, {});
      expect(res.status).toBe(500);
    });

    it('returns 502 when Supabase returns an HTTP error and 500 on network error', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'DB error' }), { status: 500 })
      );

      const failRes = await apiApp.request(`/api/v1/rubrics/${VALID_TYPE_ID}`, {}, testEnv);
      expect(failRes.status).toBe(502);

      vi.restoreAllMocks();
      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('network down'));

      const netRes = await apiApp.request(`/api/v1/rubrics/${VALID_TYPE_ID}`, {}, testEnv);
      expect(netRes.status).toBe(500);
    });

    it('returns 200 with active and retired criteria for the track and public Cache-Control', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify(sampleCriteria), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const res = await apiApp.request(`/api/v1/rubrics/${VALID_TYPE_ID}`, {}, testEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
      expect(res.headers.get('Server-Timing')).toContain('db_rubric;dur=');

      const body = await res.json();
      expect(body).toEqual({
        interview_type_id: VALID_TYPE_ID,
        criteria: sampleCriteria,
      });

      const requestedUrl = String(fetchSpy.mock.calls[0]?.[0]);
      expect(requestedUrl).toContain(`interview_type_id=eq.${VALID_TYPE_ID}`);
      expect(requestedUrl).not.toContain('is_active=eq.true');
    });

    it('filters to active criteria when active=true is requested', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify([sampleCriteria[0]]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const res = await apiApp.request(`/api/v1/rubrics/${VALID_TYPE_ID}?active=true`, {}, testEnv);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.criteria).toEqual([sampleCriteria[0]]);

      const requestedUrl = String(fetchSpy.mock.calls[0]?.[0]);
      expect(requestedUrl).toContain(`interview_type_id=eq.${VALID_TYPE_ID}`);
      expect(requestedUrl).toContain('is_active=eq.true');
    });
  });

  describe('PATCH /api/v1/rubrics/:id', () => {
    it('returns 401 when Authorization header is missing', async () => {
      const res = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: 'Updated Label' }),
        },
        testEnv
      );
      expect(res.status).toBe(401);
    });

    it('returns 401 when Bearer token is invalid', async () => {
      stubRubricFetch('admin');

      const res = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer invalid-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ label: 'Updated Label' }),
        },
        testEnv
      );
      expect(res.status).toBe(401);
    });

    it.each(['candidate', 'interviewer'] as const)(
      'returns 403 for %s role without issuing a PATCH to Supabase',
      async (role) => {
        const patchSpy = vi.fn();
        stubRubricFetch(role, patchSpy);
        const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });

        const res = await apiApp.request(
          `/api/v1/rubrics/${VALID_CRITERION_ID}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ label: 'Updated Label' }),
          },
          testEnv
        );

        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: 'Forbidden' });
        expect(patchSpy).not.toHaveBeenCalled();
      }
    );

    it('returns 400 on invalid UUID, malformed JSON, empty body, or invalid fields', async () => {
      const patchSpy = vi.fn();
      stubRubricFetch('admin', patchSpy);
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const badIdRes = await apiApp.request(
        '/api/v1/rubrics/not-a-uuid',
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ label: 'Updated' }),
        },
        testEnv
      );
      expect(badIdRes.status).toBe(400);

      const badJsonRes = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: '{invalid',
        },
        testEnv
      );
      expect(badJsonRes.status).toBe(400);

      const invalidBodies = [
        {},
        { label: '   ' },
        { display_order: -1 },
        { display_order: 1.5 },
        { display_order: '1' },
        { scale_descriptions: 'not-an-object' },
        { scale_descriptions: { '1': 'Missing keys 2-5' } },
        { scale_descriptions: { ...validScaleDescriptions, '6': 'Extra key' } },
        { scale_descriptions: { ...validScaleDescriptions, '1': '   ' } },
        { scale_descriptions: { ...validScaleDescriptions, '3': { description: '   ' } } },
        {
          scale_descriptions: {
            ...validScaleDescriptions,
            '4': { description: 'Ok', example: 123 },
          },
        },
      ];

      for (const body of invalidBodies) {
        const res = await apiApp.request(
          `/api/v1/rubrics/${VALID_CRITERION_ID}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          },
          testEnv
        );
        expect(res.status).toBe(400);
      }

      expect(patchSpy).not.toHaveBeenCalled();
    });

    it('returns 404 when no matching rubric criterion row is updated', async () => {
      stubRubricFetch(
        'admin',
        () =>
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      );
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ label: 'Updated Label' }),
        },
        testEnv
      );

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Rubric criterion not found' });
    });

    it('returns 502 when upstream Supabase PATCH fails', async () => {
      stubRubricFetch(
        'admin',
        () =>
          new Response(JSON.stringify({ message: 'DB failure' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          })
      );
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ label: 'Updated Label' }),
        },
        testEnv
      );

      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'Failed to update rubric criterion' });
    });

    it('returns 200 with updated criterion for admin and forwards JWT + Prefer header', async () => {
      const updatedRow = {
        id: VALID_CRITERION_ID,
        interview_type_id: VALID_TYPE_ID,
        criterion_key: 'domain_modeling',
        label: 'Domain Modeling',
        scale_descriptions: validScaleDescriptions,
        display_order: 2,
        is_active: true,
      };

      const patchSpy = vi.fn((_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify([updatedRow]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      stubRubricFetch('admin', patchSpy);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });
      const rawToken = auth.replace(/^Bearer\s+/, '');

      const res = await apiApp.request(
        `/api/v1/rubrics/${VALID_CRITERION_ID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            label: '  Domain Modeling  ',
            display_order: 2,
            scale_descriptions: validScaleDescriptions,
          }),
        },
        testEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing')).toContain('db_update_rubric_criterion');
      expect(await res.json()).toEqual({ criterion: updatedRow });

      expect(patchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = patchSpy.mock.calls[0];
      expect(url).toContain(`/rest/v1/rubric_criteria?id=eq.${VALID_CRITERION_ID}`);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${rawToken}`);
      expect(headers.Prefer).toBe('return=representation');
      expect(JSON.parse(String(init?.body))).toEqual({
        label: 'Domain Modeling',
        display_order: 2,
        scale_descriptions: validScaleDescriptions,
      });
    });
  });
});