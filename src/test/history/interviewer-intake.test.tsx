import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import * as analytics from '../../lib/analytics';
import { PublicScorecardPage } from '../../pages/PublicScorecardPage';
import { ToastProvider } from '../../components/common/Toast';
import { CandidateHistoryPage } from '../../pages/CandidateHistoryPage';
import { mockAuth } from '../_shared/mock-auth';

const SUPPORT = 'support@example.com';
const session = { access_token: 'token' } as Session;

const SCORECARD = {
  id: 'eval-1',
  candidate_name: 'Alex Chen',
  interview_type_name: 'DSA / LeetCode',
  question_title: 'LRU Cache',
  hireability: 'Hire',
  overall_feedback: 'Good work.',
  created_at: '2026-11-14T10:00:00Z',
  scores: [],
};

interface ApiOptions {
  status?: string | null;
  supportEmail?: string | null;
  apply?: () => Response;
  me?: () => Response;
  types?: () => Response;
}

/** Answers the page's requests, and returns the paths called and the applications sent. */
function stubApi({ status = null, supportEmail = SUPPORT, apply, me, types }: ApiOptions = {}) {
  const paths: string[] = [];
  const applications: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      paths.push(url);
      if (url === '/api/v1/interviewers/me') {
        return me?.() ?? Response.json({ interviewer: status && { status }, support_email: supportEmail });
      }
      if (url === '/api/v1/interview-types') {
        return (
          types?.() ??
          Response.json({
            interview_types: [
              { id: '1', slug: 'dsa', name: 'DSA / LeetCode', display_order: 1 },
              { id: '2', slug: 'lld', name: 'LLD Coding', display_order: 2 },
            ],
          })
        );
      }
      if (url === '/api/v1/interviewers') {
        applications.push(JSON.parse(String(init.body)));
        return apply?.() ?? Response.json({ interviewer: { status: 'pending' } }, { status: 201 });
      }
      if (url.startsWith('/api/v1/scorecard')) {
        return Response.json({ scorecard: SCORECARD });
      }
      return Response.json({ evaluations: [] });
    })
  );
  return { paths, applications };
}

function renderHistory() {
  render(
    <MemoryRouter initialEntries={['/history']}>
      <CandidateHistoryPage />
    </MemoryRouter>
  );
}

const pageLoaded = () => screen.findByText('No mock interview records yet');
const INVITE = 'Want to run mock interviews on MockSignal?';
const submitButton = () =>
  within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Submit application' });
const choose = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function fillInForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Become an interviewer' }));
  choose(/seniority/, 'senior');
  choose(/experience/, 'light');
  fireEvent.click(await screen.findByLabelText('LLD Coding'));
}

beforeEach(() => {
  mockAuth('candidate', { session });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('What a candidate sees on /history', () => {
  it.each([
    [null, INVITE],
    ['pending', 'Interviewer application under review.'],
    ['denied', /Your interviewer application wasn't approved\./],
    ['revoked', /You no longer have interviewer access\./],
  ])('with record %s', async (status, message) => {
    stubApi({ status });
    renderHistory();
    expect(await screen.findByText(message)).toBeDefined();
    // Only someone who never applied can apply
    expect(Boolean(screen.queryByRole('button', { name: 'Become an interviewer' }))).toBe(status === null);
    expect(screen.getByRole('link', { name: 'Contact support' }).getAttribute('href')).toBe(
      `mailto:${SUPPORT}`
    );
  });

  it('leaves out the support link when no address is set', async () => {
    stubApi({ status: 'denied', supportEmail: null });
    renderHistory();
    expect(await screen.findByText(/wasn't approved/)).toBeDefined();
    expect(screen.queryByText('Contact support')).toBeNull();
  });

  it('shows nothing, and keeps the page working, when the status cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubApi({ me: () => Response.json({}, { status: 502 }) });
    renderHistory();
    expect(await pageLoaded()).toBeDefined();
    expect(screen.queryByText(INVITE)).toBeNull();
  });
});

describe('Everyone else', () => {
  it.each(['interviewer', 'admin'] as const)('%ss never see it', async (role) => {
    mockAuth(role, { session });
    const { paths } = stubApi();
    renderHistory();
    await pageLoaded();
    expect(screen.queryByText(INVITE)).toBeNull();
    expect(paths).not.toContain('/api/v1/interviewers/me');
  });

  it('stays hidden until the role has loaded', async () => {
    mockAuth('candidate', { session, role: null, profile: null });
    const { paths } = stubApi();
    renderHistory();
    await pageLoaded();
    expect(paths).not.toContain('/api/v1/interviewers/me');
  });
});

describe('The application form', () => {
  it('sends the answers, then shows the application as under review', async () => {
    const track = vi.spyOn(analytics, 'trackEvent');
    const { applications } = stubApi();
    renderHistory();
    await fillInForm();
    fireEvent.click(submitButton());

    expect(await screen.findByText('Interviewer application under review.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(applications).toEqual([{ seniority: 'senior', experience: 'light', tracks: ['lld'] }]);
    // The answers are never tracked
    expect(track.mock.calls.filter(([name]) => name.startsWith('interviewer_'))).toEqual([
      ['interviewer_banner_clicked', { intake_source: 'history' }],
      ['interviewer_application_submitted', { intake_source: 'history' }],
    ]);
  });

  it('needs all three answers', async () => {
    stubApi();
    renderHistory();
    fireEvent.click(await screen.findByRole('button', { name: 'Become an interviewer' }));
    expect(screen.getByText(/Only you and MockSignal admins can see your answers/)).toBeDefined();
    expect(submitButton().disabled).toBe(true);
    choose(/seniority/, 'junior');
    choose(/experience/, 'none');
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(await screen.findByLabelText('DSA / LeetCode'));
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('DSA / LeetCode'));
    expect(submitButton().disabled).toBe(true);
  });

  it('keeps the answers and shows the error when it is refused', async () => {
    stubApi({ apply: () => Response.json({ error: 'You have already applied' }, { status: 409 }) });
    renderHistory();
    await fillInForm();
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toBe('You have already applied');
    expect(screen.getByLabelText<HTMLSelectElement>(/seniority/).value).toBe('senior');
    await waitFor(() => expect(submitButton().disabled).toBe(false));
  });

  it('says so when the interview types cannot be loaded', async () => {
    stubApi({ types: () => Response.json({}, { status: 502 }) });
    renderHistory();
    fireEvent.click(await screen.findByRole('button', { name: 'Become an interviewer' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load the interview types');
  });
});

describe('On a scorecard', () => {
  const SCORECARD_INVITE = 'Give someone else feedback this useful.';
  const SIGN_IN = 'Done multiple mock interviews?';
  const UNDER_REVIEW = 'Interviewer application under review.';

  async function renderScorecard() {
    render(
      <MemoryRouter initialEntries={['/r/token']}>
        <ToastProvider>
          <Routes>
            <Route path="/r/:token" element={<PublicScorecardPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );
    await screen.findByText("Alex Chen's Evaluation");
  }

  it('asks signed-out visitors to sign in, not to apply', async () => {
    mockAuth(null);
    const { paths } = stubApi();
    await renderScorecard();
    expect(screen.getByText(SIGN_IN)).toBeDefined();
    expect(screen.queryByText(SCORECARD_INVITE)).toBeNull();
    expect(paths).not.toContain('/api/v1/interviewers/me');
  });

  it('invites a signed-in candidate, who can apply without leaving the page', async () => {
    const track = vi.spyOn(analytics, 'trackEvent');
    stubApi();
    await renderScorecard();
    expect(await screen.findByText(SCORECARD_INVITE)).toBeDefined();
    expect(screen.queryByText(SIGN_IN)).toBeNull();
    await fillInForm();
    expect(track).toHaveBeenCalledWith('interviewer_banner_clicked', { intake_source: 'scorecard' });
    fireEvent.click(submitButton());
    expect(await screen.findByText(UNDER_REVIEW)).toBeDefined();
    expect(track).toHaveBeenCalledWith('interviewer_application_submitted', {
      intake_source: 'scorecard',
    });
  });

  it.each(['denied', 'revoked'])('shows nothing to someone %s', async (status) => {
    const { paths } = stubApi({ status });
    await renderScorecard();
    await waitFor(() => expect(paths).toContain('/api/v1/interviewers/me'));
    expect(screen.queryByText(SCORECARD_INVITE)).toBeNull();
    expect(screen.queryByText(/wasn't approved|no longer have/)).toBeNull();
  });

  it.each(['interviewer', 'admin'] as const)('shows neither banner to %ss', async (role) => {
    mockAuth(role, { session });
    const { paths } = stubApi();
    await renderScorecard();
    expect(screen.queryByText(SCORECARD_INVITE)).toBeNull();
    expect(paths).not.toContain('/api/v1/interviewers/me');
  });
});
