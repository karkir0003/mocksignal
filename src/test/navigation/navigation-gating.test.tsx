import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Navbar } from '../../components/layout/Navbar';
import { HomePage } from '../../pages/HomePage';
import { mockAuth } from '../_shared/mock-auth';

describe('Role-Based Navigation Gating (Navbar)', () => {
  it('renders only Public brand and Sign In for unauthenticated visitors', () => {
    mockAuth(null);

    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );

    expect(screen.getByText('MockSignal')).toBeDefined();
    expect(screen.queryByText('Grade Interview')).toBeNull();
    expect(screen.queryByText('Question Bank')).toBeNull();
    expect(screen.queryByText('Rubrics')).toBeNull();
    expect(screen.queryByText('Users')).toBeNull();
    expect(screen.queryByText('My Sessions')).toBeNull();
  });

  it('renders "My Sessions" for candidates, but gates staff and admin tabs', () => {
    mockAuth('candidate');

    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );

    expect(screen.getByText('My Sessions')).toBeDefined();
    expect(screen.queryByText('Grade Interview')).toBeNull();
    expect(screen.queryByText('Question Bank')).toBeNull();
    expect(screen.queryByText('Rubrics')).toBeNull();
    expect(screen.queryByText('Users')).toBeNull();
  });

  it('renders "Grade Interview" for Interviewers, but gates "Question Bank" and "Rubrics"', () => {
    mockAuth('interviewer');

    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );

    expect(screen.getByText('Grade Interview')).toBeDefined();
    expect(screen.getByText('My Sessions')).toBeDefined();
    // Managing questions and rubrics is admin-only
    expect(screen.queryByText('Question Bank')).toBeNull();
    expect(screen.queryByText('Rubrics')).toBeNull();
    expect(screen.queryByText('Users')).toBeNull();
  });

  it('renders ALL tabs including "Rubrics" for Admins', () => {
    mockAuth('admin');

    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );

    expect(screen.getByText('Grade Interview')).toBeDefined();
    expect(screen.getByText('Question Bank')).toBeDefined();
    expect(screen.getByText('Rubrics')).toBeDefined();
    expect(screen.getByText('Users')).toBeDefined();
    expect(screen.getByText('My Sessions')).toBeDefined();
  });

  it('renders "Read Documentation" CTA on HomePage pointing to the project GitHub repository', () => {
    mockAuth(null);

    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );

    const docLink = screen.getByRole('link', { name: /read documentation/i });
    expect(docLink).toBeDefined();
    expect(docLink.getAttribute('href')).toBe('https://github.com/karkir0003/mocksignal');
    expect(docLink.getAttribute('target')).toBe('_blank');
    expect(docLink.getAttribute('rel')).toContain('noopener');
  });
});

describe('HomePage redirect for signed-in users', () => {
  it.each([
    ['admin', 'grading page'],
    ['interviewer', 'grading page'],
    ['candidate', 'sessions page'],
  ] as const)('sends %s to the %s', (role, page) => {
    mockAuth(role);
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/grade" element={<p>grading page</p>} />
          <Route path="/history" element={<p>sessions page</p>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText(page)).toBeDefined();
  });
});
