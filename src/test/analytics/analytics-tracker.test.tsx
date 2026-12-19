import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { AnalyticsTracker } from '../../components/common/AnalyticsTracker';
import { initGA, trackPageView } from '../../lib/analytics';

vi.mock('../../lib/analytics', () => ({
  initGA: vi.fn(),
  trackPageView: vi.fn(),
}));

function NavigateButton({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      go {to}
    </button>
  );
}

describe('AnalyticsTracker', () => {
  beforeEach(() => {
    vi.mocked(initGA).mockClear();
    vi.mocked(trackPageView).mockClear();
    document.title = 'MockSignal';
  });

  it('renders nothing', () => {
    const { container } = render(
      <MemoryRouter>
        <AnalyticsTracker />
      </MemoryRouter>
    );
    expect(container.innerHTML).toBe('');
  });

  it('initializes GA once and tracks the initial page view with search params', () => {
    render(
      <MemoryRouter initialEntries={['/admin?tab=questions']}>
        <AnalyticsTracker />
      </MemoryRouter>
    );

    expect(initGA).toHaveBeenCalledTimes(1);
    expect(trackPageView).toHaveBeenCalledTimes(1);
    expect(trackPageView).toHaveBeenCalledWith('/admin?tab=questions', 'MockSignal');
  });

  it('tracks a page view on each route change without re-initializing GA', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AnalyticsTracker />
        <NavigateButton to="/history" />
        <NavigateButton to="/history?candidate=abc" />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText('go /history'));
    fireEvent.click(screen.getByText('go /history?candidate=abc'));

    expect(initGA).toHaveBeenCalledTimes(1);
    expect(vi.mocked(trackPageView).mock.calls.map(([path]) => path)).toEqual([
      '/',
      '/history',
      '/history?candidate=abc',
    ]);
  });
});
