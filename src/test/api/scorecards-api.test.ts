import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';

const VALID_TOKEN = '00000000-0000-0000-0000-000000000201';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

const sampleScorecard = {
  id: 'eval-1',
  candidate_name: 'Alex Rivera',
  interview_type_name: 'DSA / LeetCode',
  question_title: 'LRU Cache',
  hireability: 'Strong Hire',
  overall_feedback: 'Clean O(1) design.',
  interviewed_at: '2026-11-14',
  scores: [
    {
      criterion_key: 'optimality',
      criterion_label: 'Old Optimality Label',
      score: 4,
      justification: 'Optimal O(1) operations.',
    },
  ],
};

function mockSupabaseScorecardFetch(options: {
  rpcResponse?: Response | Error;
  typesResponse?: Response | Error;
  criteriaResponse?: Response | Error;
}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/rest/v1/rpc/get_evaluation_by_token')) {
      if (options.rpcResponse instanceof Error) {
        throw options.rpcResponse;
      }
      return (
        options.rpcResponse ??
        new Response(JSON.stringify(sampleScorecard), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }

    if (url.includes('/rest/v1/interview_types')) {
      if (options.typesResponse instanceof Error) {
        throw options.typesResponse;
      }
      return (
        options.typesResponse ??
        new Response(
          JSON.stringify([
            { id: 'type-dsa', slug: 'dsa', name: 'DSA / LeetCode', display_order: 1, is_active: true },
            { id: 'type-lld', slug: 'lld', name: 'LLD Coding', display_order: 2, is_active: true },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    }

    if (url.includes('/rest/v1/rubric_criteria')) {
      if (options.criteriaResponse instanceof Error) {
        throw options.criteriaResponse;
      }
      return (
        options.criteriaResponse ??
        new Response(
          JSON.stringify([
            {
              id: 'dsa-opt',
              interview_type_id: 'type-dsa',
              criterion_key: 'optimality',
              label: 'Optimality of Solution',
              display_order: 1,
              is_active: true,
              scale_descriptions: { '4': { description: 'Derived optimal approach' } },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

describe('GET /api/v1/scorecards/:token', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 400 when token is not a valid UUID without querying Supabase', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const res = await apiApp.request('/api/v1/scorecards/not-a-uuid', {}, testEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid scorecard token' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 500 when Supabase env configuration is missing', async () => {
    const res = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, {});
    expect(res.status).toBe(500);
  });

  it('returns 404 when no scorecard matches the token', async () => {
    mockSupabaseScorecardFetch({
      rpcResponse: new Response(JSON.stringify(null), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });

    const res = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, testEnv);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Evaluation scorecard not found' });
  });

  it('returns 502 when upstream PostgREST/RPC returns HTTP error and 500 on network error', async () => {
    mockSupabaseScorecardFetch({
      rpcResponse: new Response(JSON.stringify({ message: 'RPC error' }), { status: 500 }),
    });

    const rpcFailRes = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, testEnv);
    expect(rpcFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseScorecardFetch({
      criteriaResponse: new Response(JSON.stringify({ message: 'Criteria error' }), { status: 500 }),
    });

    const criteriaFailRes = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, testEnv);
    expect(criteriaFailRes.status).toBe(502);

    vi.restoreAllMocks();
    mockSupabaseScorecardFetch({
      rpcResponse: new Error('network down'),
    });

    const netFailRes = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, testEnv);
    expect(netFailRes.status).toBe(500);
  });

  it('returns 200 with enriched scorecard scores (no separate criteriaMap or internal DB fields) and private Cache-Control', async () => {
    const fetchSpy = mockSupabaseScorecardFetch({
      criteriaResponse: new Response(
        JSON.stringify([
          {
            interview_type_id: 'type-dsa',
            criterion_key: 'optimality',
            label: 'Optimality of Solution',
            scale_descriptions: { '4': { description: 'Derived optimal approach' } },
          },
          {
            interview_type_id: 'type-lld',
            criterion_key: 'optimality',
            label: 'LLD Optimality',
            scale_descriptions: { '4': 'Should be filtered out' },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    });

    const res = await apiApp.request(`/api/v1/scorecards/${VALID_TOKEN}`, {}, testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=60');
    const serverTiming = res.headers.get('Server-Timing') ?? '';
    expect(serverTiming).toContain('db_scorecard;dur=');
    expect(serverTiming).toContain('db_tracks;dur=');
    expect(serverTiming).toContain('db_rubric;dur=');
    expect(serverTiming).toContain('total;dur=');

    const body = await res.json();
    expect(body.criteriaMap).toBeUndefined();
    expect(body.scorecard).toEqual({
      ...sampleScorecard,
      scores: [
        {
          criterion_key: 'optimality',
          criterion_label: 'Optimality of Solution',
          score: 4,
          justification: 'Optimal O(1) operations.',
          scale_descriptions: { '4': { description: 'Derived optimal approach' } },
        },
      ],
    });

    const criteriaCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).includes('/rest/v1/rubric_criteria')
    );
    expect(criteriaCall?.[0]).toContain('interview_type_id=eq.type-dsa');
    expect(criteriaCall?.[0]).not.toContain('display_order');
    expect(criteriaCall?.[0]).not.toContain('select=id');
  });
});
