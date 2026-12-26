import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminDashboardPage } from '../../pages/AdminDashboardPage';
import { ToastProvider } from '../../components/common/Toast';
import { ROLE_CAPABILITIES } from '../../../functions/api/_shared/permissions';
import * as AuthModule from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { mockAuth } from '../_shared/mock-auth';

// jsdom has no canvas for the publish animation
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

const mockInterviewTypes = [
  { id: 'type-1', slug: 'dsa', name: 'DSA / LeetCode', display_order: 1 },
];

const mockCriteria = [
  {
    id: 'crit-1',
    interview_type_id: 'type-1',
    criterion_key: 'optimality',
    label: 'Optimality of solution',
    display_order: 1,
    is_active: true,
    scale_descriptions: {
      '1': 'Level 1 Very Poor',
      '2': 'Level 2 Below Bar',
      '3': 'Level 3 Meets Bar',
      '4': 'Level 4 Strong',
      '5': 'Level 5 Exceptional',
    },
  },
  {
    id: 'crit-2',
    interview_type_id: 'type-1',
    criterion_key: 'communication',
    label: 'Clear Communication',
    display_order: 2,
    is_active: true,
    scale_descriptions: {
      '1': 'Comm 1',
      '2': 'Comm 2',
      '3': 'Comm 3',
      '4': 'Comm 4',
      '5': 'Comm 5',
    },
  },
];

const mockQuestions = [
  { id: 'q-1', interview_type_id: 'type-1', title: 'LRU Cache' },
];

describe('Grade Interview Page: Defaults & Required Field Validations', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/v1/interview-types') {
          return new Response(
            JSON.stringify({ interview_types: mockInterviewTypes }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        if (url === '/api/v1/questions') {
          return new Response(
            JSON.stringify({ questions: mockQuestions }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        if (url.includes('/api/v1/rubrics/type-1')) {
          return new Response(
            JSON.stringify({ interview_type_id: 'type-1', criteria: mockCriteria }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        if (url.startsWith('/api/v1/evaluations')) {
          return new Response(
            JSON.stringify({ evaluations: [], has_more: false }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      })
    );

    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: { id: 'admin-1', email: 'admin@example.com' } as any,
      session: { access_token: 'fake-jwt' } as any,
      profile: { id: 'admin-1', email: 'admin@example.com', role: 'admin', created_at: '', email_confirmed_at: '' },
      role: 'admin',
      capabilities: ROLE_CAPABILITIES.admin,
      isAdmin: true,
      isInterviewer: false,
      canGrade: true,
      isLoading: false,
      isConfigured: true,
      signInWithPassword: vi.fn(),
      signInWithMagicLink: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
    });

    vi.spyOn(supabase, 'from').mockImplementation(() => {
      throw new Error('AdminDashboardPage should not query Supabase tables directly');
    });
  });

  it('initializes with NO defaults selected for track, rubric scores, questions, or verdict', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    // Wait for reference data to finish loading
    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    // 1. Verify Track has NO default selected
    expect(screen.getByText('No Interview Track Selected')).toBeDefined();

    // 2. Select track actively
    fireEvent.click(screen.getByText('DSA / LeetCode'));

    // 3. Verify Track is now selected
    expect(screen.getByText('Track Selected ✓')).toBeDefined();

    // 4. Verify Overall Hireability Verdict has NO default selected
    expect(screen.getByText('Selection Required *')).toBeDefined();

    // 5. Verify Rubric criteria show "Score Required *" (unscored by default)
    await waitFor(() => {
      expect(screen.getAllByText('Score Required *').length).toBe(2);
    });

    // 6. Verify Rubric header counter shows 0/2 Scored
    expect(screen.getByText('0/2 Scored (Required)')).toBeDefined();

    // 7. Verify Question combobox has placeholder selected by default
    const selectEl = screen.getByRole('combobox') as HTMLSelectElement;
    expect(selectEl.value).toBe('');
  });

  it('updates progress indicator and removes required badge when an interviewer scores a criterion', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    // Select track first
    fireEvent.click(screen.getByText('DSA / LeetCode'));

    // Wait for criteria to populate
    await waitFor(() => {
      expect(screen.getByText('0/2 Scored (Required)')).toBeDefined();
    });

    // Click Level 4 (Strong) on the first criterion ("Optimality of solution")
    const level4Buttons = screen.getAllByText(/4 • Strong/);
    fireEvent.click(level4Buttons[0]);

    // Counter updates from 0/2 to 1/2 Scored
    expect(screen.getByText('1/2 Scored (Required)')).toBeDefined();

    // The first criterion now shows Selected: 4/5 • Strong
    expect(screen.getByText('Selected: 4/5')).toBeDefined();

    // Click Level 3 (Meets Bar) on the second criterion
    const level3Buttons = screen.getAllByText(/3 • Meets Bar/);
    fireEvent.click(level3Buttons[1]);

    // All criteria now scored! Header displays green completion badge
    expect(screen.getByText('All 2 Scored ✓')).toBeDefined();
  });

  it('updates overall verdict indicator when interviewer selects a verdict', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    // Select track
    fireEvent.click(screen.getByText('DSA / LeetCode'));

    expect(screen.getByText('Selection Required *')).toBeDefined();

    // Click 'Strong Hire' verdict
    fireEvent.click(screen.getByText('Strong Hire'));

    // Required badge turns into green 'Verdict Selected ✓'
    expect(screen.getByText('Verdict Selected ✓')).toBeDefined();
  });

  it('purges any stale drafts from localStorage on mount and starts completely unselected', async () => {
    // Simulate pre-existing stale drafts in localStorage
    localStorage.setItem('mock_rubric_admin_draft_v1', JSON.stringify({ selectedTypeId: 'type-1' }));
    localStorage.setItem('mock_rubric_admin_draft_v2', JSON.stringify({ selectedTypeId: 'type-1' }));
    localStorage.setItem('mock_rubric_admin_draft_v3', JSON.stringify({ selectedTypeId: 'type-1', hireability: 'Hire' }));

    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    // Stale drafts should be wiped
    expect(localStorage.getItem('mock_rubric_admin_draft_v1')).toBeNull();
    expect(localStorage.getItem('mock_rubric_admin_draft_v2')).toBeNull();
    expect(localStorage.getItem('mock_rubric_admin_draft_v3')).toBeNull();

    // Verify track is NOT selected
    expect(screen.getByText('No Interview Track Selected')).toBeDefined();
    // Verify both Track and Verdict show "Selection Required *"
    const requiredBadges = screen.getAllByText('Selection Required *');
    expect(requiredBadges.length).toBe(2);
  });

  it('resets form fields when Reset Form button is clicked', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    // Select track and verdict
    fireEvent.click(screen.getByText('DSA / LeetCode'));
    fireEvent.click(screen.getByText('Hire'));

    expect(screen.getByText('Track Selected ✓')).toBeDefined();
    expect(screen.getByText('Verdict Selected ✓')).toBeDefined();

    // Click Reset Form
    fireEvent.click(screen.getByText('Reset Form'));

    // Returns to unselected state: track callout is visible and both badges show Selection Required *
    expect(screen.getByText('No Interview Track Selected')).toBeDefined();
    const requiredBadges = screen.getAllByText('Selection Required *');
    expect(requiredBadges.length).toBe(2);
  });

  it('renders Resend Email button for past evaluations and triggers email dispatch', async () => {
    const mockEval = {
      id: 'eval-123',
      public_token: 'token-abc',
      interview_type_id: 'type-1',
      interview_type_name: 'DSA / LeetCode',
      question_title: 'LRU Cache',
      hireability: 'Hire',
      overall_feedback: 'Solid work',
      interviewed_at: '2026-11-15',
      created_at: '2026-11-15T00:00:00Z',
      candidates: {
        id: 'cand-1',
        email: 'alex@example.com',
        full_name: 'Alex Johnson',
        created_at: '',
      },
      evaluation_scores: [],
    };

    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(() => {
      throw new Error('AdminDashboardPage should not query Supabase tables directly');
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/v1/interview-types') {
        return new Response(
          JSON.stringify({ interview_types: mockInterviewTypes }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/v1/questions') {
        return new Response(
          JSON.stringify({ questions: mockQuestions }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/rubrics/type-1')) {
        return new Response(
          JSON.stringify({ interview_type_id: 'type-1', criteria: mockCriteria }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/v1/evaluations')) {
        return new Response(
          JSON.stringify({ evaluations: [mockEval], has_more: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/v1/reports') {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <AdminDashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
    });

    expect(fromSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/interview-types',
      expect.objectContaining({ headers: expect.any(Object) })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/questions',
      expect.objectContaining({ headers: expect.any(Object) })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/rubrics/type-1?active=true',
      { cache: 'no-store' }
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/evaluations?limit=30&offset=0',
      expect.objectContaining({ headers: expect.any(Object) })
    );

    const resendBtn = screen.getByRole('button', { name: /resend email/i });
    expect(resendBtn).toBeDefined();

    fireEvent.click(resendBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/reports',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ evaluationId: 'eval-123' }),
        })
      );
    });
  });

  describe('custom question already in the bank', () => {
    async function fillFormWithCustomQuestion(title: string) {
      render(
        <MemoryRouter>
          <ToastProvider>
            <AdminDashboardPage />
          </ToastProvider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.queryByText('Loading interview rubrics and questions...')).toBeNull();
      });

      fireEvent.change(screen.getByPlaceholderText('e.g. Alex Chen'), {
        target: { value: 'Alex Rivera' },
      });
      fireEvent.change(screen.getByPlaceholderText('e.g. alex.chen@example.com'), {
        target: { value: 'alex@example.com' },
      });
      fireEvent.click(screen.getByText('DSA / LeetCode'));
      await waitFor(() => {
        expect(screen.getByText('0/2 Scored (Required)')).toBeDefined();
      });
      fireEvent.click(screen.getByText('+ Add Custom Question'));
      fireEvent.change(screen.getByPlaceholderText(/Design YouTube/), { target: { value: title } });
      fireEvent.click(screen.getByText('Strong Hire'));
      fireEvent.change(screen.getByPlaceholderText(/High-level synthesis/), {
        target: { value: 'Detailed feedback' },
      });
      fireEvent.click(screen.getAllByText(/4 • Strong/)[0]);
      fireEvent.click(screen.getAllByText(/3 • Meets Bar/)[1]);
    }

    function submitForm() {
      fireEvent.submit(
        screen.getByPlaceholderText(/High-level synthesis/).closest('form') as HTMLFormElement
      );
    }

    function submitCalls() {
      return vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url, init]) => String(url) === '/api/v1/evaluations' && init?.method === 'POST'
        );
    }

    it('catches a title differing only by case and padding before submitting', async () => {
      await fillFormWithCustomQuestion('  lru cache ');
      submitForm();

      expect(
        await screen.findByText(
          '"LRU Cache" is already in the question bank. Please select it from the dropdown.'
        )
      ).toBeDefined();
      expect(submitCalls()).toHaveLength(0);
    });

    it('hides save-to-bank from interviewers and submits the question as unsaved', async () => {
      mockAuth('interviewer');
      await fillFormWithCustomQuestion('Brand New Prompt');

      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(
        screen.getByText('Saved for this session; not added to the shared bank.')
      ).toBeDefined();

      submitForm();
      await waitFor(() => expect(submitCalls()).toHaveLength(1));
      expect(JSON.parse(String(submitCalls()[0][1]?.body))).toMatchObject({
        question_title: 'Brand New Prompt',
        save_question_to_bank: false,
      });
    });

    it('keeps the save-to-bank checkbox for admins', async () => {
      await fillFormWithCustomQuestion('Brand New Prompt');
      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    });

    it('on a 409 shows the message, refreshes questions, and keeps the entered feedback', async () => {
      const baseFetch = vi.mocked(fetch).getMockImplementation()!;
      let bankHasQuestion = false;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === '/api/v1/evaluations' && init?.method === 'POST') {
          bankHasQuestion = true;
          return new Response(JSON.stringify({ error: 'Please select it from the dropdown.' }), {
            status: 409,
          });
        }
        if (url === '/api/v1/questions' && bankHasQuestion) {
          return new Response(
            JSON.stringify({
              questions: [
                ...mockQuestions,
                { id: 'q-2', interview_type_id: 'type-1', title: 'Rate Limiter' },
              ],
            }),
            { status: 200 }
          );
        }
        return baseFetch(input, init);
      });

      await fillFormWithCustomQuestion('rate limiter');
      submitForm();

      expect(await screen.findByText('Please select it from the dropdown.')).toBeDefined();
      expect(submitCalls()).toHaveLength(1);

      const feedback = screen.getByPlaceholderText(/High-level synthesis/) as HTMLTextAreaElement;
      expect(feedback.value).toBe('Detailed feedback');
      expect(screen.getByText('All 2 Scored ✓')).toBeDefined();

      fireEvent.click(screen.getByText(/Select from Bank/));
      expect(screen.getByRole('option', { name: 'Rate Limiter' })).toBeDefined();
    });
  });
});
