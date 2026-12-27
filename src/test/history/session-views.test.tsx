import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CandidateHistoryPage } from '../../pages/CandidateHistoryPage';
import * as Analytics from '../../lib/analytics';
import { supabase } from '../../lib/supabase';
import { mockAuth } from '../_shared/mock-auth';

function evaluation(id: string, question: string, candidate: string) {
  return {
    id,
    public_token: `token-${id}`,
    candidate_id: `cand-${id}`,
    interview_type_name: 'LLD Coding',
    question_title: question,
    hireability: 'Hire',
    interviewed_at: '2026-12-01',
    created_at: '2026-12-01T00:00:00Z',
    candidates: { id: `cand-${id}`, full_name: candidate, email: `${id}@example.com` },
    evaluation_scores: [{ criterion_key: 'k', criterion_label: 'K', score: 4 }],
  };
}

const SUBMITTED = evaluation('submitted', 'Splitwise', 'Alex Rivera');
const RECEIVED = evaluation('received', 'Parking Lot', 'Me');

function CurrentUrl() {
  const { pathname, search } = useLocation();
  return <p data-testid="url">{pathname + search}</p>;
}

function renderAt(entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/history" element={<CandidateHistoryPage />} />
        <Route path="/r/:token" element={null} />
      </Routes>
      <CurrentUrl />
    </MemoryRouter>
  );
}

const requestedUrls = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));
const tab = (name: string) => screen.getByRole('link', { name });

beforeEach(() => {
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
    data: { session: { access_token: 'test-token' } },
    error: null,
  } as never);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json({ evaluations: [url.startsWith('/api/v1/history') ? RECEIVED : SUBMITTED] })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('My Sessions views', () => {
  it.each([
    ['interviewer', 'Feedback I submitted', '/history?view=submitted'],
    ['interviewer', 'Feedback I submitted', '/history'],
    ['interviewer', 'Feedback I submitted', '/history?view=unknown'],
    ['admin', 'All sessions', '/history?view=submitted'],
    ['admin', 'All sessions', '/history'],
  ] as const)('shows a %s "%s" at %s', async (role, label, entry) => {
    mockAuth(role);
    renderAt(entry);

    expect(await screen.findByText('Splitwise')).toBeDefined();
    expect(screen.queryByText('Parking Lot')).toBeNull();
    expect(tab(label).getAttribute('aria-current')).toBe('page');
    expect(tab('Feedback I received').getAttribute('aria-current')).toBeNull();
    expect(screen.getByTestId('url').textContent).toBe('/history?view=submitted');
  });

  it.each(['interviewer', 'admin'] as const)(
    'shows a %s the feedback they received, as a candidate would see it',
    async (role) => {
      mockAuth(role);
      renderAt('/history?view=received');

      expect(await screen.findByText('Parking Lot')).toBeDefined();
      expect(requestedUrls()).toEqual(['/api/v1/history']);
      expect(screen.getByText('Mock Interview Progression')).toBeDefined();
      expect(screen.getByText('Overall Average Score')).toBeDefined();
      expect(screen.queryByLabelText('Filter by candidate')).toBeNull();
      expect(tab('Feedback I received').getAttribute('aria-current')).toBe('page');
    }
  );

  it('switches views through the URL without mixing the two lists', async () => {
    mockAuth('interviewer');
    renderAt('/history');
    await screen.findByText('Splitwise');
    fireEvent.change(screen.getByLabelText('Search sessions'), { target: { value: 'Split' } });

    fireEvent.click(tab('Feedback I received'));
    expect(screen.queryByText('Splitwise')).toBeNull();
    expect(await screen.findByText('Parking Lot')).toBeDefined();
    expect(screen.getByTestId('url').textContent).toBe('/history?view=received');

    fireEvent.click(tab('Feedback I submitted'));
    expect(screen.queryByText('Parking Lot')).toBeNull();
    expect(await screen.findByText('Splitwise')).toBeDefined();
    expect(screen.getByTestId('url').textContent).toBe('/history?view=submitted');
  });

  it('adds the view to older links without losing the candidate', async () => {
    mockAuth('interviewer');
    renderAt('/history?candidate=cand-submitted');
    expect(await screen.findByText('Overall Average Score')).toBeDefined();
    expect(screen.getByTestId('url').textContent).toBe(
      '/history?candidate=cand-submitted&view=submitted'
    );
  });

  it('keeps the view in the URL when filtering by candidate', async () => {
    mockAuth('interviewer');
    renderAt('/history?view=submitted');
    fireEvent.click(await screen.findByText('Alex Rivera'));
    expect(screen.getByTestId('url').textContent).toBe('/history?view=submitted&candidate=cand-submitted');

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('url').textContent).toBe('/history?view=submitted');
  });

  it.each([
    ['interviewer', '/history', 'submitted'],
    ['interviewer', '/history?view=received', 'received'],
    ['admin', '/history', 'submitted'],
    ['candidate', '/history', 'received'],
  ] as const)('tells analytics when a %s at %s sees the %s view', async (role, entry, view) => {
    const trackEvent = vi.spyOn(Analytics, 'trackEvent');
    mockAuth(role);
    renderAt(entry);

    fireEvent.click(await screen.findByRole('link', { name: /View Full Rubric/ }));
    expect(trackEvent.mock.calls).toEqual([
      ['history_viewed', { view, role }],
      ['history_scorecard_opened', { evaluation_id: view, track: 'LLD Coding', view, role }],
    ]);
  });

  it('tells analytics once per tab switch', async () => {
    const trackEvent = vi.spyOn(Analytics, 'trackEvent');
    mockAuth('interviewer');
    renderAt('/history');
    await screen.findByText('Splitwise');
    fireEvent.click(tab('Feedback I received'));
    await screen.findByText('Parking Lot');

    expect(trackEvent.mock.calls.map(([, params]) => params?.view)).toEqual(['submitted', 'received']);
  });

  it('keeps the tabs when an interviewer has received nothing yet', async () => {
    mockAuth('interviewer');
    vi.mocked(fetch).mockImplementation(async () => Response.json({ evaluations: [] }));
    renderAt('/history?view=received');

    expect(await screen.findByText('No mock interview records yet')).toBeDefined();
    expect(tab('Feedback I submitted')).toBeDefined();
  });

  it.each(['/history', '/history?view=submitted', '/history?view=received'])(
    'shows candidates their own feedback at %s, with no tabs',
    async (entry) => {
      mockAuth('candidate');
      renderAt(entry);

      expect(await screen.findByText('Parking Lot')).toBeDefined();
      await waitFor(() => expect(requestedUrls()).toEqual(['/api/v1/history']));
      expect(screen.queryByRole('navigation', { name: 'Feedback views' })).toBeNull();
      expect(screen.getByTestId('url').textContent).toBe(entry);
    }
  );
});
