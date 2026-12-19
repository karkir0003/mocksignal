import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CandidateStatsOverview } from '../../components/history/CandidateStatsOverview';
import { EvaluationMetrics } from '../../lib/candidateStats';

const metrics: EvaluationMetrics = {
  totalSessions: 4,
  overallAvg: 3.666,
  axisAverages: [
    { key: 'design', label: 'System Design', avg: 4.25, count: 4 },
    { key: 'testing', label: 'Testing', avg: 3, count: 1 },
  ],
};

const emptyMetrics: EvaluationMetrics = { totalSessions: 0, overallAvg: 0, axisAverages: [] };

describe('CandidateStatsOverview', () => {
  it('shows total sessions and the overall average to one decimal', () => {
    render(<CandidateStatsOverview metrics={metrics} isStaffView={false} />);

    expect(screen.getByText('4')).toBeDefined();
    expect(screen.getByText('3.7')).toBeDefined();
  });

  it('highlights the first (top) axis as the top evaluated skill', () => {
    render(<CandidateStatsOverview metrics={metrics} isStaffView={false} />);

    // Label appears in both the top-skill card and the per-axis breakdown
    expect(screen.getAllByText('System Design')).toHaveLength(2);
    expect(screen.getByText('4.3 / 5.0 Average')).toBeDefined();
  });

  it('renders a per-axis breakdown with pluralized evaluation counts', () => {
    render(<CandidateStatsOverview metrics={metrics} isStaffView={false} />);

    expect(screen.getByText('Longitudinal Performance by Rubric Axis')).toBeDefined();
    expect(screen.getByText('Evaluated 4 times')).toBeDefined();
    expect(screen.getByText('Evaluated 1 time')).toBeDefined();
  });

  it('labels the breakdown differently for staff vs candidates', () => {
    const { unmount } = render(<CandidateStatsOverview metrics={metrics} isStaffView />);
    expect(screen.getByText('Candidate average across sessions')).toBeDefined();
    unmount();

    render(<CandidateStatsOverview metrics={metrics} isStaffView={false} />);
    expect(screen.getByText('Average across all sessions')).toBeDefined();
  });

  it('falls back gracefully when there are no scores yet', () => {
    render(<CandidateStatsOverview metrics={emptyMetrics} isStaffView={false} />);

    expect(screen.getByText('0.0')).toBeDefined();
    expect(screen.getByText('General')).toBeDefined();
    expect(screen.getByText('Awaiting scores')).toBeDefined();
    expect(screen.queryByText('Longitudinal Performance by Rubric Axis')).toBeNull();
  });
});
