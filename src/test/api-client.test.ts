import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AnalyticsModule from '../lib/analytics';
import { fetchApi, parseServerTiming } from '../lib/apiClient';

describe('API Client Telemetry & Server-Timing Parser', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Hono Server-Timing header metrics into numeric ms fields', () => {
    expect(parseServerTiming(null)).toEqual({});
    expect(
      parseServerTiming(
        'db_scorecard;dur=12.34;desc="Scorecard RPC & tracks",db_rubric;dur=8.12;desc="Track rubric criteria",total;dur=21.46;desc="Total Response Time"'
      )
    ).toEqual({
      db_scorecard_ms: 12.3,
      db_rubric_ms: 8.1,
      server_ms: 21.5,
    });
  });

  it('emits anonymized api_request_timed event without tokens or PII', async () => {
    const trackSpy = vi.spyOn(AnalyticsModule, 'trackEvent').mockImplementation(() => {});
    const secretToken = '00000000-0000-0000-0000-000000000201';

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Server-Timing': 'db_scorecard;dur=10.5,total;dur=14.2',
        },
      })
    );

    const res = await fetchApi('/api/v1/scorecards/:token', `/api/v1/scorecards/${secretToken}`);
    expect(res.status).toBe(200);

    expect(trackSpy).toHaveBeenCalledTimes(1);
    const [eventName, payload] = trackSpy.mock.calls[0];
    expect(eventName).toBe('api_request_timed');
    expect(payload).toMatchObject({
      endpoint: '/api/v1/scorecards/:token',
      method: 'GET',
      status: 200,
      ok: true,
      db_scorecard_ms: 10.5,
      server_ms: 14.2,
    });
    expect(typeof payload?.duration_ms).toBe('number');
    expect(JSON.stringify(payload)).not.toContain(secretToken);
  });

  it('emits status 0 and rethrows when fetch fails with a network error', async () => {
    const trackSpy = vi.spyOn(AnalyticsModule, 'trackEvent').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

    await expect(
      fetchApi('/api/v1/auth/profile', '/api/v1/auth/profile', {
        headers: { Authorization: 'Bearer secret-jwt' },
      })
    ).rejects.toThrow('offline');

    expect(trackSpy).toHaveBeenCalledTimes(1);
    const [eventName, payload] = trackSpy.mock.calls[0];
    expect(eventName).toBe('api_request_timed');
    expect(payload).toMatchObject({
      endpoint: '/api/v1/auth/profile',
      method: 'GET',
      status: 0,
      ok: false,
    });
    expect(JSON.stringify(payload)).not.toContain('secret-jwt');
  });
});
