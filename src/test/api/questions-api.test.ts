import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiApp } from '../../../functions/api/app';
import {
  createQuestion,
  deleteQuestion,
  findQuestionByTrackAndTitle,
  getActiveQuestions,
  updateQuestion,
  type QuestionRow,
} from '../../../functions/api/_shared/queries';
import {
  createSyntheticJwksFixture,
  jwksJsonResponse,
  type SyntheticJwksFixture,
} from './_shared/jwks-test-helper';

vi.mock('../../../functions/api/_shared/queries', () => ({
  getActiveQuestions: vi.fn(),
  createQuestion: vi.fn(),
  findQuestionByTrackAndTitle: vi.fn(),
  updateQuestion: vi.fn(),
  deleteQuestion: vi.fn(),
}));

const mockedGetActiveQuestions = vi.mocked(getActiveQuestions);
const mockedCreateQuestion = vi.mocked(createQuestion);
const mockedFindQuestionByTrackAndTitle = vi.mocked(findQuestionByTrackAndTitle);
const mockedUpdateQuestion = vi.mocked(updateQuestion);
const mockedDeleteQuestion = vi.mocked(deleteQuestion);

const TYPE_UUID = '11111111-1111-4111-8111-111111111111';
const QUESTION_UUID = '22222222-2222-4222-8222-222222222222';

const mockQuestions: QuestionRow[] = [
  { id: 'q-1', interview_type_id: 'type-1', title: 'Design a Rate Limiter' },
  { id: 'q-2', interview_type_id: 'type-1', title: 'LRU Cache' },
];

describe('questions API', () => {
  let jwks: SyntheticJwksFixture;
  let mockEnv: { SUPABASE_URL: string; SUPABASE_ANON_KEY: string };

  beforeAll(async () => {
    jwks = await createSyntheticJwksFixture('questions-kid');
    mockEnv = {
      SUPABASE_URL: jwks.supabaseUrl,
      SUPABASE_ANON_KEY: 'test-anon-key',
    };
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  function stubAuthFetch(role: 'admin' | 'interviewer' | 'candidate') {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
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

        return new Response('Unexpected fetch URL', { status: 500 });
      })
    );
  }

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
      const auth = await jwks.signBearerToken({ email: 'candidate@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        { headers: { Authorization: auth } },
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

        const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });

        const res = await apiApp.request(
          '/api/v1/questions',
          { headers: { Authorization: auth } },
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
          { token: expect.any(String) }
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

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        { headers: { Authorization: auth } },
        mockEnv
      );

      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'Failed to load questions' });
    });

    it('returns 500 when Supabase query throws', async () => {
      stubAuthFetch('admin');
      mockedGetActiveQuestions.mockRejectedValue(new Error('network error'));

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        { headers: { Authorization: auth } },
        mockEnv
      );

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Failed to load questions' });
    });

    it('logs a structured api_error (route pattern, no query string) when the query throws', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      stubAuthFetch('admin');
      mockedGetActiveQuestions.mockRejectedValue(new Error('network error'));

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions?track=secret-search',
        { headers: { Authorization: auth } },
        mockEnv
      );

      expect(res.status).toBe(500);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'api_error',
          scope: 'questions.list',
          method: 'GET',
          route: '/api/v1/questions',
          error: expect.objectContaining({ name: 'Error', message: 'network error' }),
        })
      );
      const logged = JSON.stringify(consoleErrorSpy.mock.calls);
      expect(logged).not.toContain('secret-search');
      expect(logged).not.toContain('Bearer');
      consoleErrorSpy.mockRestore();
    });
  });

  describe('POST /api/v1/questions', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('returns 401 when Authorization header is missing', async () => {
      const res = await apiApp.request(
        '/api/v1/questions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interview_type_id: TYPE_UUID, title: 'Rate Limiter' }),
        },
        mockEnv
      );
      expect(res.status).toBe(401);
      expect(mockedCreateQuestion).not.toHaveBeenCalled();
    });

    it.each(['candidate', 'interviewer'] as const)(
      'returns 403 for %s role without calling createQuestion',
      async (role) => {
        stubAuthFetch(role);
        const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });

        const res = await apiApp.request(
          '/api/v1/questions',
          {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ interview_type_id: TYPE_UUID, title: 'Rate Limiter' }),
          },
          mockEnv
        );

        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: 'Forbidden' });
        expect(mockedCreateQuestion).not.toHaveBeenCalled();
      }
    );

    it('returns 400 on invalid JSON or invalid fields', async () => {
      stubAuthFetch('admin');
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const badJsonRes = await apiApp.request(
        '/api/v1/questions',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: '{invalid',
        },
        mockEnv
      );
      expect(badJsonRes.status).toBe(400);

      const invalidBodies = [
        { interview_type_id: 'not-a-uuid', title: 'Rate Limiter' },
        { interview_type_id: TYPE_UUID, title: '   ' },
      ];

      for (const body of invalidBodies) {
        const res = await apiApp.request(
          '/api/v1/questions',
          {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          },
          mockEnv
        );
        expect(res.status).toBe(400);
      }

      expect(mockedCreateQuestion).not.toHaveBeenCalled();
    });

    it('returns 201 for admin with trimmed payload and headers', async () => {
      stubAuthFetch('admin');
      const created: QuestionRow = {
        id: QUESTION_UUID,
        interview_type_id: TYPE_UUID,
        title: 'Rate Limiter',
      };
      mockedCreateQuestion.mockResolvedValue({
        ok: true,
        status: 201,
        data: [created],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            interview_type_id: `  ${TYPE_UUID}  `,
            title: '  Rate Limiter  ',
          }),
        },
        mockEnv
      );

      expect(res.status).toBe(201);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing')).toContain('db_create_question');
      expect(mockedCreateQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        {
          token: expect.any(String),
          input: { interview_type_id: TYPE_UUID, title: 'Rate Limiter' },
        }
      );
      expect(await res.json()).toEqual({ question: created });
    });

    it('reactivates an inactive question when POST hits a 409 conflict', async () => {
      stubAuthFetch('admin');
      const inactive: QuestionRow = {
        id: QUESTION_UUID,
        interview_type_id: TYPE_UUID,
        title: 'Rate Limiter',
        is_active: false,
      } as QuestionRow;
      const reactivated: QuestionRow = {
        id: QUESTION_UUID,
        interview_type_id: TYPE_UUID,
        title: 'Rate Limiter',
        is_active: true,
      } as QuestionRow;

      mockedCreateQuestion.mockResolvedValue({
        ok: false,
        status: 409,
        data: null,
      } as never);
      mockedFindQuestionByTrackAndTitle.mockResolvedValue({
        ok: true,
        status: 200,
        data: [inactive],
      } as never);
      mockedUpdateQuestion.mockResolvedValue({
        ok: true,
        status: 200,
        data: [reactivated],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            interview_type_id: TYPE_UUID,
            title: 'Rate Limiter',
          }),
        },
        mockEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mockedFindQuestionByTrackAndTitle).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        {
          token: expect.any(String),
          interviewTypeId: TYPE_UUID,
          title: 'Rate Limiter',
        }
      );
      expect(mockedUpdateQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        {
          token: expect.any(String),
          id: QUESTION_UUID,
          input: { is_active: true, title: 'Rate Limiter' },
        }
      );
      expect(await res.json()).toEqual({ question: reactivated });
    });

    it('returns 409 when POST conflicts with an already-active question', async () => {
      stubAuthFetch('admin');
      mockedCreateQuestion.mockResolvedValue({
        ok: false,
        status: 409,
        data: null,
      } as never);
      mockedFindQuestionByTrackAndTitle.mockResolvedValue({
        ok: true,
        status: 200,
        data: [
          {
            id: QUESTION_UUID,
            interview_type_id: TYPE_UUID,
            title: 'Rate Limiter',
            is_active: true,
          },
        ],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions',
        {
          method: 'POST',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            interview_type_id: TYPE_UUID,
            title: 'Rate Limiter',
          }),
        },
        mockEnv
      );

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: 'An active question with this title already exists in this track',
      });
      expect(mockedUpdateQuestion).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /api/v1/questions/:id', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each(['candidate', 'interviewer'] as const)(
      'returns 403 for %s role without calling updateQuestion',
      async (role) => {
        stubAuthFetch(role);
        const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });

        const res = await apiApp.request(
          `/api/v1/questions/${QUESTION_UUID}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ title: 'Updated' }),
          },
          mockEnv
        );

        expect(res.status).toBe(403);
        expect(mockedUpdateQuestion).not.toHaveBeenCalled();
      }
    );

    it('returns 400 on invalid id or empty/invalid patch body', async () => {
      stubAuthFetch('admin');
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const badIdRes = await apiApp.request(
        '/api/v1/questions/not-a-uuid',
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: 'Updated' }),
        },
        mockEnv
      );
      expect(badIdRes.status).toBe(400);

      const badBodies = [{}, { title: '   ' }, { interview_type_id: 'bad' }, { is_active: 'true' }];
      for (const body of badBodies) {
        const res = await apiApp.request(
          `/api/v1/questions/${QUESTION_UUID}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          },
          mockEnv
        );
        expect(res.status).toBe(400);
      }

      expect(mockedUpdateQuestion).not.toHaveBeenCalled();
    });

    it('returns 404 when no matching question row is updated', async () => {
      stubAuthFetch('admin');
      mockedUpdateQuestion.mockResolvedValue({
        ok: true,
        status: 200,
        data: [],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/questions/${QUESTION_UUID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: 'Updated' }),
        },
        mockEnv
      );

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Question not found' });
    });

    it('returns 409 when updating a question conflicts with an existing title', async () => {
      stubAuthFetch('admin');
      mockedUpdateQuestion.mockResolvedValue({
        ok: false,
        status: 409,
        data: null,
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/questions/${QUESTION_UUID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: 'LRU Cache' }),
        },
        mockEnv
      );

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: 'A question with this title already exists in this track',
      });
    });

    it('returns 200 with updated question for admin', async () => {
      stubAuthFetch('admin');
      const updated: QuestionRow = {
        id: QUESTION_UUID,
        interview_type_id: TYPE_UUID,
        title: 'Distributed Rate Limiter',
      };
      mockedUpdateQuestion.mockResolvedValue({
        ok: true,
        status: 200,
        data: [updated],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/questions/${QUESTION_UUID}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: auth,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title: '  Distributed Rate Limiter  ' }),
        },
        mockEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing')).toContain('db_update_question');
      expect(await res.json()).toEqual({ question: updated });
    });
  });

  describe('DELETE /api/v1/questions/:id', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each(['candidate', 'interviewer'] as const)(
      'returns 403 for %s role without calling deleteQuestion',
      async (role) => {
        stubAuthFetch(role);
        const auth = await jwks.signBearerToken({ email: `${role}@mocksignal.dev` });

        const res = await apiApp.request(
          `/api/v1/questions/${QUESTION_UUID}`,
          {
            method: 'DELETE',
            headers: { Authorization: auth },
          },
          mockEnv
        );

        expect(res.status).toBe(403);
        expect(mockedDeleteQuestion).not.toHaveBeenCalled();
      }
    );

    it('returns 400 on invalid question id', async () => {
      stubAuthFetch('admin');
      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        '/api/v1/questions/not-a-uuid',
        {
          method: 'DELETE',
          headers: { Authorization: auth },
        },
        mockEnv
      );

      expect(res.status).toBe(400);
      expect(mockedDeleteQuestion).not.toHaveBeenCalled();
    });

    it('returns 404 when no matching question row is deactivated', async () => {
      stubAuthFetch('admin');
      mockedDeleteQuestion.mockResolvedValue({
        ok: true,
        status: 200,
        data: [],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/questions/${QUESTION_UUID}`,
        {
          method: 'DELETE',
          headers: { Authorization: auth },
        },
        mockEnv
      );

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Question not found' });
    });

    it('returns 200 and soft-deletes question for admin', async () => {
      stubAuthFetch('admin');
      mockedDeleteQuestion.mockResolvedValue({
        ok: true,
        status: 200,
        data: [{ id: QUESTION_UUID }],
      } as never);

      const auth = await jwks.signBearerToken({ email: 'admin@mocksignal.dev' });

      const res = await apiApp.request(
        `/api/v1/questions/${QUESTION_UUID}`,
        {
          method: 'DELETE',
          headers: { Authorization: auth },
        },
        mockEnv
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      expect(res.headers.get('Server-Timing')).toContain('db_delete_question');
      expect(mockedDeleteQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          supabaseUrl: mockEnv.SUPABASE_URL,
          supabaseAnonKey: mockEnv.SUPABASE_ANON_KEY,
        }),
        { token: expect.any(String), id: QUESTION_UUID }
      );
      expect(await res.json()).toEqual({ id: QUESTION_UUID, deleted: true });
    });
  });
});