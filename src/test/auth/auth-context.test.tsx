import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockOnAuthStateChange, mockSignOut, mockFrom } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockSignOut: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signOut: mockSignOut,
    },
    from: mockFrom,
  },
}));

import { AuthProvider, useAuth } from '../../contexts/AuthContext';

function TestConsumer() {
  const { session, user, profile, role, isAdmin, isInterviewer, canGrade, isLoading, refreshProfile, signOut } =
    useAuth();

  return (
    <div>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="has-session">{String(Boolean(session))}</span>
      <span data-testid="user-email">{user?.email ?? 'none'}</span>
      <span data-testid="profile-role">{profile?.role ?? 'none'}</span>
      <span data-testid="role">{role ?? 'none'}</span>
      <span data-testid="is-admin">{String(isAdmin)}</span>
      <span data-testid="is-interviewer">{String(isInterviewer)}</span>
      <span data-testid="can-grade">{String(canGrade)}</span>
      <button onClick={() => void refreshProfile()}>refresh</button>
      <button onClick={() => void signOut()}>signout</button>
    </div>
  );
}

describe('AuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('deduplicates mount-time getSession and INITIAL_SESSION profile fetches and does not query supabase.from', async () => {
    const fakeSession = {
      access_token: 'token-123',
      user: { id: 'user-1', email: 'interviewer@example.com' },
    };

    mockGetSession.mockResolvedValue({ data: { session: fakeSession }, error: null });

    let authCallback: ((event: string, session: typeof fakeSession | null) => void) | null = null;
    const unsubscribe = vi.fn();
    mockOnAuthStateChange.mockImplementation((cb) => {
      authCallback = cb;
      // Fire INITIAL_SESSION synchronously with the same access token
      cb('INITIAL_SESSION', fakeSession);
      return { data: { subscription: { unsubscribe } } };
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          user: { id: 'user-1', email: 'interviewer@example.com' },
          profile: {
            id: 'user-1',
            email: 'interviewer@example.com',
            role: 'interviewer',
            created_at: '2026-01-01T00:00:00Z',
          },
          capabilities: {
            canGrade: true,
            canManageQuestions: false,
            canManageRubrics: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/auth/profile', {
      headers: {
        Authorization: 'Bearer token-123',
      },
    });
    expect(mockFrom).not.toHaveBeenCalled();

    expect(screen.getByTestId('has-session').textContent).toBe('true');
    expect(screen.getByTestId('user-email').textContent).toBe('interviewer@example.com');
    expect(screen.getByTestId('profile-role').textContent).toBe('interviewer');
    expect(screen.getByTestId('role').textContent).toBe('interviewer');
    expect(screen.getByTestId('is-admin').textContent).toBe('false');
    expect(screen.getByTestId('is-interviewer').textContent).toBe('true');
    expect(screen.getByTestId('can-grade').textContent).toBe('true');

    // Firing INITIAL_SESSION again with the same token stays deduplicated
    await act(async () => {
      authCallback?.('INITIAL_SESSION', fakeSession);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Explicit refreshProfile forces a fresh /api/v1/auth/profile call
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user: { id: 'user-1', email: 'interviewer@example.com' },
          profile: {
            id: 'user-1',
            email: 'interviewer@example.com',
            role: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
          capabilities: {
            canGrade: true,
            canManageQuestions: true,
            canManageRubrics: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await act(async () => {
      screen.getByText('refresh').click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('is-admin').textContent).toBe('true');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('role').textContent).toBe('admin');

    // signOut clears session, user, and profile
    await act(async () => {
      screen.getByText('signout').click();
    });

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('has-session').textContent).toBe('false');
    expect(screen.getByTestId('user-email').textContent).toBe('none');
    expect(screen.getByTestId('profile-role').textContent).toBe('none');
    expect(screen.getByTestId('can-grade').textContent).toBe('false');
  });

  it('clears stale session and signs out locally when /api/v1/auth/profile returns 401', async () => {
    const staleSession = {
      access_token: 'stale-token',
      user: { id: 'user-1', email: 'stale@example.com' },
    };

    mockGetSession.mockResolvedValue({ data: { session: staleSession }, error: null });
    mockOnAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    }));

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized: invalid Supabase token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen.getByTestId('has-session').textContent).toBe('false');
    expect(screen.getByTestId('user-email').textContent).toBe('none');
    expect(screen.getByTestId('profile-role').textContent).toBe('none');
  });
});
