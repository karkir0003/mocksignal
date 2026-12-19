import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logError, stripQuery, truncate } from '../../../../functions/api/_shared/log';
import { fetchSupabaseJson } from '../../../../functions/api/_shared/supabase';

const config = { supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'anon-key-123' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('log helpers', () => {
  it('truncates long text and strips query strings', () => {
    expect(truncate('a'.repeat(250))).toHaveLength(201);
    expect(truncate('short')).toBe('short');
    expect(stripQuery('/rest/v1/evaluations?id=eq.abc&select=*')).toBe('/rest/v1/evaluations');
    expect(stripQuery('/rest/v1/rpc/submit_evaluation')).toBe('/rest/v1/rpc/submit_evaluation');
  });

  it('logError emits a structured api_error with the route pattern and a short stack', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = new Hono();
    app.patch('/api/v1/questions/:id', (c) => {
      logError('questions.update', new TypeError('boom'), c);
      return c.json({ error: 'Failed to update question' }, 500);
    });

    await app.request('/api/v1/questions/abc-123?q=secret', { method: 'PATCH' });

    const [entry] = spy.mock.calls[0] as [Record<string, unknown>];
    expect(entry).toMatchObject({
      event: 'api_error',
      scope: 'questions.update',
      method: 'PATCH',
      route: '/api/v1/questions/:id',
      error: { name: 'TypeError', message: 'boom' },
    });
    const stack = (entry.error as { stack?: string }).stack ?? '';
    expect(stack.split('\n').length).toBeLessThanOrEqual(5);
    expect(JSON.stringify(entry)).not.toContain('abc-123');
    expect(JSON.stringify(entry)).not.toContain('secret');
  });

  it('logError handles non-Error values and omits request fields without a context', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logError('auth.verify', 'plain string failure');
    expect(spy).toHaveBeenCalledWith({
      event: 'api_error',
      scope: 'auth.verify',
      error: { name: 'NonError', message: 'plain string failure' },
    });
  });
});

describe('fetchSupabaseJson upstream error logging', () => {
  it('returns and logs PostgREST code/message on 5xx without query string, token or apikey', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'PGRST301',
              message: 'JWT invalid',
              details: 'row value candidate@example.com',
              hint: null,
            }),
            { status: 500 }
          )
      )
    );

    const res = await fetchSupabaseJson(config, '/rest/v1/evaluations?id=eq.abc-123', {
      token: 'user-jwt-secret',
    });

    expect(res).toEqual({
      ok: false,
      status: 500,
      data: null,
      error: { code: 'PGRST301', message: 'JWT invalid' },
    });
    expect(spy).toHaveBeenCalledWith({
      event: 'supabase_error',
      method: 'GET',
      path: '/rest/v1/evaluations',
      status: 500,
      code: 'PGRST301',
      message: 'JWT invalid',
    });
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain('abc-123');
    expect(logged).not.toContain('user-jwt-secret');
    expect(logged).not.toContain('anon-key-123');
    expect(logged).not.toContain('candidate@example.com');
  });

  it('logs 4xx upstream errors as warnings (e.g. expected 409 conflicts)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: '23505', message: 'duplicate key' }), {
            status: 409,
          })
      )
    );

    const res = await fetchSupabaseJson(config, '/rest/v1/questions', {
      method: 'POST',
      body: { title: 'x' },
    });

    expect(res.ok).toBe(false);
    expect(res.error).toEqual({ code: '23505', message: 'duplicate key' });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'supabase_error', method: 'POST', status: 409 })
    );
  });

  it('tolerates non-JSON error bodies', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));

    const res = await fetchSupabaseJson(config, '/rest/v1/profiles');
    expect(res.error).toEqual({ code: null, message: null });
  });

  it('does not log on success', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200 })));

    const res = await fetchSupabaseJson(config, '/rest/v1/profiles');
    expect(res).toEqual({ ok: true, status: 200, data: [] });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
