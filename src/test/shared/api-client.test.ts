import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchApi, parseServerTiming } from '../../lib/apiClient';

describe('API Client Telemetry & Server-Timing Parser', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', {
      ...window.location,
      hostname: 'mocksignal.karkir0003.workers.dev',
    });
    delete (window as unknown as { gtag?: unknown }).gtag;
    window.dataLayer = [];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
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

  it('queues an Arguments entry via gtag fallback without pushing a plain dataLayer object', async () => {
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

    // Must queue an Arguments array-like entry (e[0] === 'event' && e[1] === 'api_request_timed')
    // rather than a plain { event: 'api_request_timed' } object.
    const argEntries = (window.dataLayer ?? []).filter(
      (entry): entry is IArguments =>
        typeof entry === 'object' &&
        entry !== null &&
        (entry as IArguments)[0] === 'event' &&
        (entry as IArguments)[1] === 'api_request_timed'
    );
    const plainObjectEntries = (window.dataLayer ?? []).filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'event' in entry &&
        (entry as { event?: unknown }).event === 'api_request_timed'
    );

    expect(argEntries).toHaveLength(1);
    expect(plainObjectEntries).toHaveLength(0);

    const payload = argEntries[0][2] as Record<string, unknown>;
    expect(payload).toMatchObject({
      route: '/api/v1/scorecards/:token',
      method: 'GET',
      status: 200,
      ok: true,
      db_scorecard_ms: 10.5,
      server_ms: 14.2,
    });
    expect(typeof payload.duration_ms).toBe('number');
    expect(JSON.stringify(payload)).not.toContain(secretToken);
  });

  it('calls existing window.gtag directly and emits status 0 on network errors without PII', async () => {
    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

    await expect(
      fetchApi('/api/v1/auth/profile', '/api/v1/auth/profile', {
        headers: { Authorization: 'Bearer secret-jwt' },
      })
    ).rejects.toThrow('offline');

    expect(gtagSpy).toHaveBeenCalledTimes(1);
    const [command, eventName, payload] = gtagSpy.mock.calls[0];
    expect(command).toBe('event');
    expect(eventName).toBe('api_request_timed');
    expect(payload).toMatchObject({
      route: '/api/v1/auth/profile',
      method: 'GET',
      status: 0,
      ok: false,
    });
    expect(window.dataLayer).toHaveLength(0);
    expect(JSON.stringify(payload)).not.toContain('secret-jwt');
  });
});
