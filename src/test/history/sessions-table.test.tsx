import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { SessionsTable } from '../../components/history/SessionsTable';
import { HistoryEvaluation } from '../../lib/candidateStats';
import { trackEvent } from '../../lib/analytics';

vi.mock('../../lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

type Props = ComponentProps<typeof SessionsTable>;

function buildEvaluation(overrides: Partial<HistoryEvaluation> = {}): HistoryEvaluation {
  return {
    id: 'ev-1',
    public_token: 'tok-1',
    candidate_id: 'c-1',
    interview_type_name: 'LLD',
    question_title: 'Design an LRU Cache',
    hireability: 'Hire',
    interviewed_at: '2026-03-14',
    created_at: '2026-03-14T00:00:00Z',
    evaluation_scores: [
      { criterion_key: 'design', criterion_label: 'Design', score: 4 },
      { criterion_key: 'code', criterion_label: 'Code', score: 3 },
    ],
    candidates: { id: 'c-1', full_name: 'Ada Lovelace', email: 'ada@example.com' },
    ...overrides,
  };
}

function renderTable(overrides: Partial<Props> = {}) {
  const props: Props = {
    evaluations: [buildEvaluation()],
    canGrade: true,
    onSelectCandidate: vi.fn(),
    onResetFilters: vi.fn(),
    ...overrides,
  };
  render(
    <MemoryRouter>
      <SessionsTable {...props} />
    </MemoryRouter>
  );
  return props;
}

const columnHeaders = () => screen.getAllByRole('columnheader').map((th) => th.textContent);

describe('SessionsTable', () => {
  beforeEach(() => {
    vi.mocked(trackEvent).mockClear();
  });

  it('shows an empty state with a reset action when nothing matches', () => {
    const props = renderTable({ evaluations: [] });

    expect(screen.getByText('Mock Interview Sessions (0)')).toBeDefined();
    expect(screen.getByText('No sessions match your current filters.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(props.onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('renders a row per session with date, track, question, average score and verdict', () => {
    renderTable({
      evaluations: [
        buildEvaluation(),
        buildEvaluation({ id: 'ev-2', public_token: 'tok-2', question_title: 'Splitwise', hireability: 'Strong Hire' }),
      ],
    });

    expect(screen.getByText('Mock Interview Sessions (2)')).toBeDefined();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);

    const first = within(rows[0]);
    expect(first.getByText('Mar 14, 2026')).toBeDefined();
    expect(first.getByText('LLD')).toBeDefined();
    expect(first.getByText('Design an LRU Cache')).toBeDefined();
    expect(first.getByText(/3\.5\s*\/\s*5/)).toBeDefined();
    expect(first.getByText('Hire')).toBeDefined();
    expect(within(rows[1]).getByText('Strong Hire')).toBeDefined();
  });

  it('includes the Candidate column for staff and lets them filter by candidate', () => {
    const props = renderTable({ canGrade: true });

    expect(columnHeaders()).toContain('Candidate');
    expect(screen.getByText('ada@example.com')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Ada Lovelace/ }));
    expect(props.onSelectCandidate).toHaveBeenCalledWith('c-1');
  });

  it('shows a dash for staff when the candidate record is missing', () => {
    renderTable({ evaluations: [buildEvaluation({ candidates: null })] });
    expect(screen.getByText('—')).toBeDefined();
  });

  it('hides the Candidate column for candidates', () => {
    renderTable({ canGrade: false });

    expect(columnHeaders()).not.toContain('Candidate');
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });

  it.each([
    [true, 'staff'],
    [false, 'candidate'],
  ])('links to the public scorecard and tracks the open (canGrade=%s → %s)', (canGrade, role) => {
    renderTable({ canGrade });

    const link = screen.getByRole('link', { name: /View Full Rubric/ });
    expect(link.getAttribute('href')).toBe('/r/tok-1');

    fireEvent.click(link);
    expect(trackEvent).toHaveBeenCalledWith('candidate_rubric_opened', { track: 'LLD', role });
  });
});
