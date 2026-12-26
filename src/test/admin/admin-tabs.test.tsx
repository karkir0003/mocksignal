import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AdminDashboardPage } from '../../pages/AdminDashboardPage';
import { ToastProvider } from '../../components/common/Toast';
import { Navbar } from '../../components/layout/Navbar';
import { ROLE_CAPABILITIES } from '../../lib/permissions';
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
        <AdminDashboardPage />
        <CurrentUrl />
      </ToastProvider>
    </MemoryRouter>
  );
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const url = () => screen.getByTestId('url').textContent;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ interview_types: [], questions: [], evaluations: [] }), {
          status: 200,
        })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AdminDashboardPage tabs', () => {
  it.each([
    ['questions', "You don't have permission to open Question Bank."],
    ['rubrics', "You don't have permission to open Manage Rubrics."],
  ])('sends interviewers who open ?tab=%s to grading and says why', async (tab, message) => {
    mockAuth('interviewer');
    renderAt(`/admin?tab=${tab}`);

    expect(await heading('Grade Mock Interview')).toBeDefined();
    expect(await screen.findByText(message)).toBeDefined();
    await waitFor(() => expect(url()).toBe('/admin'));
  });

  it('shows interviewers no tab switcher', async () => {
    mockAuth('interviewer');
    renderAt('/admin');

    await heading('Grade Mock Interview');
    expect(screen.queryByRole('button', { name: /Question Bank/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Manage Rubrics/ })).toBeNull();
  });

  it('follows permissions rather than the role name', async () => {
    mockAuth('interviewer', {
      capabilities: { ...ROLE_CAPABILITIES.interviewer, canManageQuestions: true },
    });
    renderAt('/admin?tab=questions');

    expect(await heading('Question Bank')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Question Bank' })).toBeDefined();
    expect(screen.getByRole('button', { name: /Question Bank/ })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Rubrics' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Manage Rubrics/ })).toBeNull();
  });

  it.each([
    ['questions', 'Question Bank'],
    ['rubrics', 'Rubric Calibration Studio'],
  ])('opens ?tab=%s for admins', async (tab, title) => {
    mockAuth('admin');
    renderAt(`/admin?tab=${tab}`);

    expect(await heading(title)).toBeDefined();
    expect(url()).toBe(`/admin?tab=${tab}`);
    expect(screen.getByRole('button', { name: /Question Bank/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /Manage Rubrics/ })).toBeDefined();
  });
});
