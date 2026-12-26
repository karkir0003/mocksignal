import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import {
  AdminRoute,
  AuthenticatedRoute,
  GuestOnlyRoute,
  StaffRoute,
} from '../../components/auth/Guards';
import { mockAuth } from '../_shared/mock-auth';

/** Renders the current location so redirects can be asserted. */
function LocationProbe({ label }: { label: string }) {
  const location = useLocation();
  return (
    <p data-testid="location">
      {label}:{location.pathname}
      {location.search}
    </p>
  );
}

function renderGuarded(guarded: ReactNode, path: string, initialEntry = path) {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path={path.split('?')[0]} element={guarded} />
        <Route path="/login" element={<LocationProbe label="login" />} />
        <Route path="/history" element={<LocationProbe label="history" />} />
        <Route path="/grade" element={<LocationProbe label="grade" />} />
        <Route path="/r/:token" element={<LocationProbe label="scorecard" />} />
      </Routes>
    </MemoryRouter>
  );
}

const location = () => screen.getByTestId('location').textContent;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('StaffRoute', () => {
  const guarded = (
    <StaffRoute>
      <p>staff content</p>
    </StaffRoute>
  );

  it('shows a loading state while auth resolves', () => {
    mockAuth(null, { isLoading: true });
    renderGuarded(guarded, '/grade');
    expect(screen.getByText('Verifying staff permissions...')).toBeDefined();
    expect(screen.queryByText('staff content')).toBeNull();
  });

  it('redirects signed-out visitors to login with an encoded redirect', () => {
    mockAuth(null);
    renderGuarded(guarded, '/grade');
    expect(location()).toBe('login:/login?redirect=%2Fgrade');
  });

  it('redirects candidates to /history', () => {
    mockAuth('candidate');
    renderGuarded(guarded, '/grade');
    expect(location()).toBe('history:/history');
  });

  it.each(['interviewer', 'admin'] as const)('renders children for %s', (role) => {
    mockAuth(role);
    renderGuarded(guarded, '/grade');
    expect(screen.getByText('staff content')).toBeDefined();
  });
});

describe('AdminRoute', () => {
  const guarded = (
    <AdminRoute>
      <p>admin content</p>
    </AdminRoute>
  );

  it('shows a loading state while auth resolves', () => {
    mockAuth(null, { isLoading: true });
    renderGuarded(guarded, '/rubrics');
    expect(screen.getByText('Verifying admin permissions...')).toBeDefined();
  });

  it('redirects signed-out visitors to login', () => {
    mockAuth(null);
    renderGuarded(guarded, '/rubrics');
    expect(location()).toBe('login:/login?redirect=%2Frubrics');
  });

  it.each(['interviewer', 'candidate'] as const)('redirects %s to /history', (role) => {
    mockAuth(role);
    renderGuarded(guarded, '/rubrics');
    expect(location()).toBe('history:/history');
  });

  it('renders children for admins', () => {
    mockAuth('admin');
    renderGuarded(guarded, '/rubrics');
    expect(screen.getByText('admin content')).toBeDefined();
  });
});

describe('AuthenticatedRoute', () => {
  const guarded = (
    <AuthenticatedRoute>
      <p>private content</p>
    </AuthenticatedRoute>
  );

  it('shows a loading state while auth resolves', () => {
    mockAuth(null, { isLoading: true });
    renderGuarded(guarded, '/sessions');
    expect(screen.getByText('Loading session...')).toBeDefined();
  });

  it('redirects signed-out visitors to login', () => {
    mockAuth(null);
    renderGuarded(guarded, '/sessions');
    expect(location()).toBe('login:/login?redirect=%2Fsessions');
  });

  it.each(['candidate', 'interviewer', 'admin'] as const)('renders children for %s', (role) => {
    mockAuth(role);
    renderGuarded(guarded, '/sessions');
    expect(screen.getByText('private content')).toBeDefined();
  });
});

describe('GuestOnlyRoute', () => {
  const guarded = (
    <GuestOnlyRoute>
      <p>login form</p>
    </GuestOnlyRoute>
  );

  it('shows a loading state while auth resolves', () => {
    mockAuth(null, { isLoading: true });
    renderGuarded(guarded, '/signin');
    expect(screen.getByText('Checking credentials...')).toBeDefined();
  });

  it('renders children for signed-out visitors', () => {
    mockAuth(null);
    renderGuarded(guarded, '/signin');
    expect(screen.getByText('login form')).toBeDefined();
  });

  it.each(['admin', 'interviewer'] as const)('sends signed-in %s to /grade', (role) => {
    mockAuth(role);
    renderGuarded(guarded, '/signin');
    expect(location()).toBe('grade:/grade');
  });

  it('sends signed-in candidates to /history', () => {
    mockAuth('candidate');
    renderGuarded(guarded, '/signin');
    expect(location()).toBe('history:/history');
  });

  it('honors the ?redirect param for signed-in users', () => {
    mockAuth('candidate');
    renderGuarded(guarded, '/signin', '/signin?redirect=%2Fr%2Ftok-123');
    expect(location()).toBe('scorecard:/r/tok-123');
  });
});
