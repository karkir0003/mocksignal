import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ComponentProps } from 'react';
import { SessionFilterBar } from '../../components/history/SessionFilterBar';

type Props = ComponentProps<typeof SessionFilterBar>;

function renderBar(overrides: Partial<Props> = {}) {
  const props: Props = {
    searchQuery: '',
    onSearchChange: vi.fn(),
    canGrade: true,
    candidateOptions: [
      { id: 'c-1', full_name: 'Ada Lovelace', email: 'ada@example.com', sessionCount: 1 },
      { id: 'c-2', full_name: 'Alan Turing', email: 'alan@example.com', sessionCount: 3 },
    ],
    selectedCandidateId: '',
    hasCandidateParam: false,
    onSelectCandidate: vi.fn(),
    onClearCandidateFilter: vi.fn(),
    ...overrides,
  };
  render(<SessionFilterBar {...props} />);
  return props;
}

const searchInput = () => screen.getByLabelText('Search sessions') as HTMLInputElement;

describe('SessionFilterBar', () => {
  it('forwards typed search text', () => {
    const props = renderBar();
    fireEvent.change(searchInput(), { target: { value: 'lru' } });
    expect(props.onSearchChange).toHaveBeenCalledWith('lru');
  });

  it('only shows the clear-search button when there is a query, and clears it', () => {
    const { onSearchChange } = renderBar({ searchQuery: 'splitwise' });

    expect(searchInput().value).toBe('splitwise');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onSearchChange).toHaveBeenCalledWith('');
  });

  it('hides the clear-search button for an empty query', () => {
    renderBar();
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('tailors the placeholder to staff vs candidates', () => {
    const { unmount } = render(<SessionFilterBar {...baseProps()} canGrade />);
    expect(searchInput().placeholder).toContain('candidate');
    unmount();

    render(<SessionFilterBar {...baseProps()} canGrade={false} />);
    expect(searchInput().placeholder).toBe('Search by question, track, or verdict...');
  });

  it('hides the candidate filter for candidates', () => {
    renderBar({ canGrade: false, hasCandidateParam: true });
    expect(screen.queryByLabelText('Filter by candidate')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('lists candidates with pluralized session counts for staff', () => {
    renderBar();

    const options = Array.from(
      (screen.getByLabelText('Filter by candidate') as HTMLSelectElement).options
    ).map((o) => o.textContent);

    expect(options).toEqual([
      'All Candidates (2)',
      'Ada Lovelace (1 session)',
      'Alan Turing (3 sessions)',
    ]);
  });

  it('reflects and changes the selected candidate', () => {
    const props = renderBar({ selectedCandidateId: 'c-1' });
    const select = screen.getByLabelText('Filter by candidate') as HTMLSelectElement;

    expect(select.value).toBe('c-1');
    fireEvent.change(select, { target: { value: 'c-2' } });
    expect(props.onSelectCandidate).toHaveBeenCalledWith('c-2');
  });

  it('shows Clear only when a candidate URL param is present', () => {
    const props = renderBar({ hasCandidateParam: true, selectedCandidateId: 'c-1' });

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(props.onClearCandidateFilter).toHaveBeenCalledTimes(1);
  });

  it('hides Clear without a candidate URL param', () => {
    renderBar({ hasCandidateParam: false });
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });
});

function baseProps(): Props {
  return {
    searchQuery: '',
    onSearchChange: vi.fn(),
    canGrade: true,
    candidateOptions: [],
    selectedCandidateId: '',
    hasCandidateParam: false,
    onSelectCandidate: vi.fn(),
    onClearCandidateFilter: vi.fn(),
  };
}
