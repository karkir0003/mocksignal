import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import type { WorkerApiEnv } from '../../../functions/api/_shared/env';

const VALID_TYPE_ID = '7eecf9e2-0ce0-4f13-8fd1-67013b0b7355';

const testEnv: WorkerApiEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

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

describe('GET /api/v1/rubrics/:interview_type_id', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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