import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { ToastProvider } from '../../components/common/Toast';
import { Navbar } from '../../components/layout/Navbar';
import { ROLE_CAPABILITIES } from '../../../functions/api/_shared/permissions';
import { mockAuth } from '../_shared/mock-auth';

function CurrentUrl() {
  const { pathname, search } = useLocation();
  return <p data-testid="url">{pathname + search}</p>;
}

function renderAt(entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <ToastProvider>
        <Navbar />
        <AppRoutes />
        <CurrentUrl />
      </ToastProvider>
    </MemoryRouter>
  );
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const expectUrl = (url: string) =>
  waitFor(() => expect(screen.getByTestId('url').textContent).toBe(url));

const HEADINGS: Record<string, string> = {
  '/grade': 'Grade Mock Interview',
  '/questions': 'Question Bank',
  '/rubrics': 'Rubric Calibration Studio',
  '/users': 'Users',
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ interview_types: [], questions: [], evaluations: [], users: [] }), {
          status: 200,
        })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Page URLs', () => {
  it.each(['/grade', '/questions', '/rubrics', '/users'])('admins can open %s', async (path) => {
    mockAuth('admin');
    renderAt(path);

    expect(await heading(HEADINGS[path])).toBeDefined();
    await expectUrl(path);
  });

  it('interviewers can open /grade, with no tab buttons', async () => {
    mockAuth('interviewer');
    renderAt('/grade');

    expect(await heading('Grade Mock Interview')).toBeDefined();
    await expectUrl('/grade');
    expect(screen.queryByRole('button', { name: /Question Bank/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Manage Rubrics/ })).toBeNull();
  });

  it.each([
    ['/questions', 'Question Bank'],
    ['/questions/', 'Question Bank'],
    ['/rubrics', 'Manage Rubrics'],
    ['/users', 'Users'],
  ])('sends interviewers who open %s to /grade and says why', async (path, label) => {
    mockAuth('interviewer');
    renderAt(path);

    expect(await heading('Grade Mock Interview')).toBeDefined();
    expect(await screen.findByText(`You don't have permission to open ${label}.`)).toBeDefined();
    await expectUrl('/grade');
  });

  it.each(['/grade', '/questions', '/rubrics', '/users'])(
    'sends candidates who open %s to /history',
    async (path) => {
      mockAuth('candidate');
      renderAt(path);
      await expectUrl('/history');
    }
  );

  it.each(['/grade', '/questions', '/rubrics', '/users'])(
    'sends signed-out visitors from %s to sign in, then back',
    async (path) => {
      mockAuth(null);
      renderAt(path);
      await expectUrl(`/login?redirect=${encodeURIComponent(path)}`);
    }
  );

  it('switches pages without reloading the data', async () => {
    mockAuth('admin');
    renderAt('/grade');
    await heading('Grade Mock Interview');
    const loads = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/v1/interview-types').length;
    expect(loads()).toBe(1);

    fireEvent.click(screen.getByRole('link', { name: 'Question Bank' }));
    expect(await heading('Question Bank')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Manage Rubrics/ }));
    expect(await heading('Rubric Calibration Studio')).toBeDefined();
    await expectUrl('/rubrics');
    expect(loads()).toBe(1);
  });

  it.each(['/grade', '/questions', '/rubrics', '/users'])(
    'shows a permission message instead of an empty %s page when the API returns 403',
    async (path) => {
      mockAuth('admin');
      vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 403 }));
      renderAt(path);

      expect(await heading("You don't have permission to view this")).toBeDefined();
      expect(screen.queryByRole('heading', { name: HEADINGS[path] })).toBeNull();
    }
  );

  it('follows permissions rather than the role name', async () => {
    mockAuth('interviewer', {
      capabilities: { ...ROLE_CAPABILITIES.interviewer, canManageQuestions: true },
    });
    renderAt('/questions');

    expect(await heading('Question Bank')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Question Bank' })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Rubrics' })).toBeNull();
  });
});
