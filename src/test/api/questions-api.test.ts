import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  getActiveQuestions,
  type QuestionRow,
} from '../../../functions/api/_shared/queries';

vi.mock('../../../functions/api/_shared/queries', () => ({
  getActiveQuestions: vi.fn(),
}));

const mockedGetActiveQuestions = vi.mocked(getActiveQuestions);

const mockEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
};

function stubAuthFetch(role: 'admin' | 'interviewer' | 'candidate') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({ id: 'user-1', email: `${role}@mocksignal.dev` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/rest/v1/profiles')) {
        return new Response(
          JSON.stringify([
            {
              id: 'user-1',
              email: `${role}@mocksignal.dev`,
              role,
              created_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Unexpected fetch URL', { status: 500 });
    })
  );
}

const mockQuestions: QuestionRow[] = [
  { id: 'q-1', interview_type_id: 'type-1', title: 'Design a Rate Limiter' },
  { id: 'q-2', interview_type_id: 'type-1', title: 'LRU Cache' },
];

describe('GET /api/v1/questions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const res = await apiApp.request('/api/v1/questions', {}, mockEnv);
    expect(res.status).toBe(401);
    expect(mockedGetActiveQuestions).not.toHaveBeenCalled();
  });

  it('returns 403 for candidate role without querying Supabase', async () => {
    stubAuthFetch('candidate');

    const res = await apiApp.request(
      '/api/v1/questions',
      { headers: { Authorization: 'Bearer valid-token' } },
      mockEnv
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
    expect(mockedGetActiveQuestions).not.toHaveBeenCalled();
  });

  it.each(['admin', 'interviewer'] as const)(
    'returns active questions with cache and timing headers for %s',
    async (role) => {
      stubAuthFetch(role);
      mockedGetActiveQuestions.mockResolvedValue({
        ok: true,
        status: 200,
        data: mockQuestions,
      } as never);

      const res = await apiApp.request(
        '/api/v1/questions',
        { headers: { Authorization: 'Bearer valid-token' } },
        mockEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing')).toContain('db_questions');
      expect(mockedGetActiveQuestions).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        { token: 'valid-token' }
      );
      expect(await res.json()).toEqual({ questions: mockQuestions });
    }
  );

  it('returns 502 when upstream Supabase query fails', async () => {
    stubAuthFetch('admin');
    mockedGetActiveQuestions.mockResolvedValue({
      ok: false,
      status: 500,
      data: null,
    } as never);

    const res = await apiApp.request(
      '/api/v1/questions',
      { headers: { Authorization: 'Bearer valid-token' } },
      mockEnv
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Failed to load questions' });
  });

  it('returns 500 when Supabase query throws', async () => {
    stubAuthFetch('admin');
    mockedGetActiveQuestions.mockRejectedValue(new Error('network error'));

    const res = await apiApp.request(
      '/api/v1/questions',
      { headers: { Authorization: 'Bearer valid-token' } },
      mockEnv
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to load questions' });
  });
});