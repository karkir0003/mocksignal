import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Navbar } from '../../components/layout/Navbar';
import { mockAuth } from '../_shared/mock-auth';

/**
 * Role gating (which links appear per role) is covered in navigation-gating.test.tsx.
 * These tests cover active-tab highlighting, the user badge, demo mode, and sign-out.
 */
function renderNavbar(initialEntry = '/') {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Navbar />
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  );
}

const ACTIVE_CLASS = 'bg-blue-50';
const linkFor = (label: string) => screen.getByText(label).closest('a') as HTMLAnchorElement;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Navbar', () => {
  it.each([
    ['/admin', 'Grade Interview'],
    ['/admin?tab=grade', 'Grade Interview'],
    ['/admin?tab=questions', 'Question Bank'],
    ['/admin?tab=rubrics', 'Rubrics'],
    ['/history', 'My Sessions'],
  ])('highlights only the active tab at %s', (entry, activeLabel) => {
    mockAuth('admin');
    renderNavbar(entry);

    for (const label of ['Grade Interview', 'Question Bank', 'Rubrics', 'My Sessions']) {
      const isActive = linkFor(label).className.includes(ACTIVE_CLASS);
      expect({ label, isActive }).toEqual({ label, isActive: label === activeLabel });
    }
  });

  it('links each tab to its route', () => {
    mockAuth('admin');
    renderNavbar();

    expect(linkFor('Grade Interview').getAttribute('href')).toBe('/admin');
    expect(linkFor('Question Bank').getAttribute('href')).toBe('/admin?tab=questions');
    expect(linkFor('Rubrics').getAttribute('href')).toBe('/admin?tab=rubrics');
    expect(linkFor('My Sessions').getAttribute('href')).toBe('/history');
  });

  it('shows the signed-in email, profile role and an Admin badge for admins', () => {
    mockAuth('admin');
    renderNavbar();

    expect(screen.getByText('admin@mocksignal.local')).toBeDefined();
    expect(screen.getByText('admin')).toBeDefined();
    expect(screen.getByText('Admin').className).toContain('bg-purple-100');
  });

  it('shows a Candidate badge for non-admins and defaults the role label', () => {
    mockAuth('interviewer', { profile: null });
    renderNavbar();

    expect(screen.getByText('Candidate')).toBeDefined();
    expect(screen.getByText('candidate')).toBeDefined();
  });

  it('shows the demo-mode badge only when Supabase is not configured', () => {
    mockAuth(null, { isConfigured: false });
    renderNavbar();
    expect(screen.getByText('Demo / Setup Mode')).toBeDefined();
  });

  it('hides the demo-mode badge when configured', () => {
    mockAuth(null);
    renderNavbar();
    expect(screen.queryByText('Demo / Setup Mode')).toBeNull();
    expect(screen.getByRole('link', { name: /Sign In/ }).getAttribute('href')).toBe('/login');
  });

  it('signs out and navigates to /login', async () => {
    const auth = mockAuth('candidate');
    renderNavbar('/history');

    fireEvent.click(screen.getByTitle('Sign out'));

    expect(auth.signOut).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('login page')).toBeDefined());
  });
});
