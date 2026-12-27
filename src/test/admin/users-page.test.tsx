import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { UsersTab } from '../../components/admin/UsersTab';
import { ToastProvider } from '../../components/common/Toast';
import * as analytics from '../../lib/analytics';
import { getUserActions } from '../../lib/userActions';
import type { Interviewer, InterviewerStatus, UserRole, UserSummary } from '../../types';
import { mockAuth } from '../_shared/mock-auth';

function buildUser(
  role: UserRole,
  status: InterviewerStatus | null,
  overrides: Partial<UserSummary> = {},
  record: Partial<Interviewer> = {}
): UserSummary {
  return {
    id: 'user-1',
    email: 'alex@example.com',
    name: 'Alex',
    role,
    created_at: '2026-01-01T00:00:00Z',
    email_verified: true,
    interviewer: status && {
      id: 'record-1',
      user_id: 'user-1',
      status,
      source: 'in_app_banner',
      seniority: 'senior',
      experience: 'light',
      tracks: ['lld', 'retired_track'],
      reviewed_by: null,
      reviewed_at: null,
      review_reason: null,
      notification_status: 'none',
      notified_at: null,
      created_at: '',
      updated_at: '',
      ...record,
    },
    ...overrides,
  };
}

/** Answers list requests with `users` and changes with `change`, and returns the calls made. */
function stubApi(users: UserSummary[], change: () => Response = () => Response.json({ changed: true, notification: 'sent' })) {
  const lists: URLSearchParams[] = [];
  const changes: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method) {
        changes.push({ method: init.method, url, body: init.body && JSON.parse(String(init.body)) });
        return change();
      }
      lists.push(new URL(url, 'http://localhost').searchParams);
      return Response.json({ users, has_more: false, pending_count: 3 });
    })
  );
  return { lists, changes };
}

function CurrentUrl() {
  const { pathname, search } = useLocation();
  return <p data-testid="url">{pathname + search}</p>;
}

function renderUsers(entry = '/users') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <ToastProvider>
        <UsersTab
          interviewTypes={[{ id: '1', slug: 'lld', name: 'LLD Coding', display_order: 1, is_active: true }]}
        />
        <CurrentUrl />
      </ToastProvider>
    </MemoryRouter>
  );
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const reasonBox = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /reason/i });
const chooseReason = (name: string) => {
  const select = screen.getByRole('combobox', { name: /^Reason/ });
  const option = within(select).getByRole<HTMLOptionElement>('option', { name });
  fireEvent.change(select, { target: { value: option.value } });
};
const confirmButton = (name: string) =>
  within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  mockAuth('admin', { session: { access_token: 'token' } as Session });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Actions for each user', () => {
  it.each<[UserRole, InterviewerStatus | null, string[]]>([
    ['candidate', null, ['Make Interviewer']],
    ['candidate', 'pending', ['Approve', 'Deny']],
    ['candidate', 'denied', ['Reinstate']],
    ['candidate', 'revoked', ['Reinstate']],
    ['interviewer', 'approved', ['Demote']],
    ['admin', null, []],
    ['admin', 'approved', []],
  ])('%s with record %s', (role, status, expected) => {
    expect(getUserActions(buildUser(role, status)).map(({ label }) => label)).toEqual(expected);
  });

  it.each<[string, UserRole, InterviewerStatus | null, string, unknown]>([
    ['Approve', 'candidate', 'pending', '/api/v1/interviewers/user-1', { decision: 'approved' }],
    ['Deny', 'candidate', 'pending', '/api/v1/interviewers/user-1', { decision: 'denied' }],
    ['Reinstate', 'candidate', 'denied', '/api/v1/interviewers/user-1', { decision: 'approved' }],
    ['Make Interviewer', 'candidate', null, '/api/v1/users/user-1/role', { role: 'interviewer' }],
    ['Demote', 'interviewer', 'approved', '/api/v1/users/user-1/role', { role: 'candidate' }],
  ])('%s sends the reason, then refreshes the list', async (label, role, status, url, change) => {
    const track = vi.spyOn(analytics, 'trackEvent');
    const { lists, changes } = stubApi([buildUser(role, status)]);
    renderUsers();

    fireEvent.click(await button(label));
    if (label === 'Reinstate') chooseReason('Other');
    fireEvent.change(reasonBox(), { target: { value: '  Good fit ' } });
    fireEvent.click(confirmButton(label));

    expect(await screen.findByText('They were emailed.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(changes).toEqual([{ method: 'PATCH', url, body: { ...(change as object), reason: 'Good fit' } }]);
    await waitFor(() => expect(lists).toHaveLength(2));
    // Only the decision is tracked, never the person or the reason
    const reviewed = 'decision' in (change as object);
    expect(track.mock.calls).toEqual(reviewed ? [['interviewer_application_reviewed', change]] : []);
  });
});

describe('The reason form', () => {
  it('needs a reason of at most 500 characters', async () => {
    stubApi([buildUser('candidate', 'pending')]);
    renderUsers();
    fireEvent.click(await button('Approve'));

    for (const [value, disabled] of [
      ['', true],
      ['   ', true],
      ['x'.repeat(501), true],
      ['x'.repeat(500), false],
    ] as const) {
      fireEvent.change(reasonBox(), { target: { value } });
      expect(confirmButton('Approve').disabled).toBe(disabled);
    }
    expect(screen.getByText('500 / 500')).toBeDefined();
  });

  it('says the applicant will see why they were denied', async () => {
    stubApi([buildUser('candidate', 'pending')]);
    renderUsers();
    fireEvent.click(await button('Deny'));
    expect(screen.getByText(/get an email that includes the reason/)).toBeDefined();
    expect(reasonBox().value).toBe('');
  });

  it('offers common reasons for Reinstate, with none chosen at first', async () => {
    const { changes } = stubApi([buildUser('candidate', 'revoked')]);
    renderUsers();
    fireEvent.click(await button('Reinstate'));

    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'Choose a reason',
      'Denied by mistake',
      'Recommended by someone we trust',
      'Resolution by email',
      'Other',
    ]);
    expect(confirmButton('Reinstate').disabled).toBe(true);
    expect(screen.queryByRole('textbox', { name: /reason/i })).toBeNull();

    chooseReason('Recommended by someone we trust');
    fireEvent.click(confirmButton('Reinstate'));
    await waitFor(() =>
      expect(changes[0]?.body).toEqual({
        decision: 'approved',
        reason: 'Recommended by someone we trust',
      })
    );
  });

  it('needs a written reason after choosing Other', async () => {
    stubApi([buildUser('candidate', 'denied')]);
    renderUsers();
    fireEvent.click(await button('Reinstate'));
    chooseReason('Other');
    expect(confirmButton('Reinstate').disabled).toBe(true);
    fireEvent.change(reasonBox(), { target: { value: 'x'.repeat(501) } });
    expect(confirmButton('Reinstate').disabled).toBe(true);
    fireEvent.change(reasonBox(), { target: { value: 'Back from leave' } });
    expect(confirmButton('Reinstate').disabled).toBe(false);
  });

  it('keeps the form open and shows the error when the change is refused', async () => {
    stubApi([buildUser('candidate', 'pending')], () =>
      Response.json({ error: 'There is no pending application to deny' }, { status: 409 })
    );
    renderUsers();
    fireEvent.click(await button('Deny'));
    fireEvent.change(reasonBox(), { target: { value: 'Not yet' } });
    fireEvent.click(confirmButton('Deny'));

    expect((await screen.findByRole('alert')).textContent).toBe('There is no pending application to deny');
    expect(reasonBox().value).toBe('Not yet');
  });

  it.each([
    [{ changed: false }, /was already updated/],
    [{ changed: true, notification: 'failed' }, /the email failed/],
    [{ changed: true, notification: 'simulated' }, /no real email was sent/],
  ])('explains the result %o', async (result, message) => {
    const track = vi.spyOn(analytics, 'trackEvent');
    stubApi([buildUser('candidate', 'denied')], () => Response.json(result));
    renderUsers();
    fireEvent.click(await button('Reinstate'));
    chooseReason('Denied by mistake');
    fireEvent.click(confirmButton('Reinstate'));
    expect(await screen.findByText(message)).toBeDefined();
    expect(track).toHaveBeenCalledTimes(result.changed ? 1 : 0);
  });
});

describe('Rows', () => {
  it('shows the application answers', async () => {
    stubApi([buildUser('candidate', 'pending')]);
    renderUsers();
    expect(await screen.findByText('alex@example.com')).toBeDefined();
    expect(screen.getByText('Senior (5+ yrs)')).toBeDefined();
    expect(screen.getByText('Light company interviewing (1–5 interviews)')).toBeDefined();
    expect(screen.getByText('LLD Coding, retired_track')).toBeDefined();
  });

  it.each<[UserRole, InterviewerStatus | null, string | null]>([
    ['candidate', null, null],
    ['candidate', 'pending', 'Application pending'],
    ['candidate', 'denied', 'Application denied'],
    ['candidate', 'revoked', 'Interviewer access removed'],
    ['interviewer', 'approved', 'Applied in app'],
    ['admin', 'approved', null],
  ])('explains the role of a %s with record %s', async (role, status, note) => {
    stubApi([buildUser(role, status)]);
    renderUsers();
    const cell = (await screen.findByText('alex@example.com')).closest('tr')!.cells[1];
    expect(cell.textContent!.toLowerCase()).toBe(`${role}${note ?? ''}`.toLowerCase());
  });

  it('shows the reason for the latest decision', async () => {
    stubApi([buildUser('candidate', 'denied', {}, { review_reason: 'Needs more experience' })]);
    renderUsers();
    expect(await screen.findByText('“Needs more experience”')).toBeDefined();
  });

  it.each<[InterviewerStatus | null, string]>([
    [null, 'Make Interviewer'],
    ['pending', 'Approve'],
    ['denied', 'Reinstate'],
  ])('does not give access before the email is verified (%s)', async (status, label) => {
    stubApi([buildUser('candidate', status, { email_verified: false })]);
    renderUsers();
    expect(((await button(label)) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('They must verify their email first.')).toBeDefined();
  });

  it('still lets an admin deny someone with an unverified email', async () => {
    stubApi([buildUser('candidate', 'pending', { email_verified: false })]);
    renderUsers();
    expect(((await button('Deny')) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(['none', 'sent'] as const)('hides Resend email when the last result is %s', async (status) => {
    stubApi([buildUser('candidate', 'denied', {}, { notification_status: status })]);
    renderUsers();
    await button('Reinstate');
    expect(screen.queryByRole('button', { name: 'Resend email' })).toBeNull();
  });

  it('resends a failed email', async () => {
    const { changes } = stubApi([buildUser('candidate', 'denied', {}, { notification_status: 'failed' })]);
    renderUsers();
    fireEvent.click(await button('Resend email'));
    expect(await screen.findByText('Email resent')).toBeDefined();
    expect(changes).toEqual([
      { method: 'POST', url: '/api/v1/interviewers/user-1/notification', body: undefined },
    ]);
  });
});

describe('Filters and search', () => {
  it('reads the filter from the URL, and keeps it there', async () => {
    const { lists } = stubApi([buildUser('candidate', 'pending')]);
    renderUsers('/users?filter=pending');
    expect((await button(/Pending 3|Pending/)).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(lists[0].get('filter')).toBe('pending'));
    expect(await screen.findByText('3')).toBeDefined();

    fireEvent.click(await button('Denied'));
    await waitFor(() => expect(lists.at(-1)?.get('filter')).toBe('denied'));
    expect(screen.getByTestId('url').textContent).toBe('/users?filter=denied');

    fireEvent.click(await button('All Users'));
    await waitFor(() => expect(lists.at(-1)?.get('filter')).toBe('all'));
    expect(screen.getByTestId('url').textContent).toBe('/users');
  });

  it('shows everyone when the filter in the URL is unknown', async () => {
    const { lists } = stubApi([]);
    renderUsers('/users?filter=nope');
    expect(await screen.findByText('No users here yet.')).toBeDefined();
    expect(lists[0].get('filter')).toBe('all');
  });

  it('searches without putting the name or email in the URL', async () => {
    const { lists } = stubApi([]);
    renderUsers();
    fireEvent.change(screen.getByLabelText('Search users'), { target: { value: ' alex@example.com ' } });
    expect(await screen.findByText('No users match your search.')).toBeDefined();
    expect(lists.at(-1)?.get('search')).toBe('alex@example.com');
    expect(screen.getByTestId('url').textContent).toBe('/users');
  });

  it('ignores a slow answer for an earlier filter', async () => {
    let answerSlowly = (_res: Response) => {};
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.includes('filter=all')
          ? new Promise<Response>((resolve) => (answerSlowly = resolve))
          : Promise.resolve(
              Response.json({ users: [buildUser('candidate', 'denied', { name: 'New' })], has_more: false, pending_count: 0 })
            )
      )
    );
    renderUsers();
    fireEvent.click(await button('Denied'));
    expect(await screen.findByText('New')).toBeDefined();
    answerSlowly(Response.json({ users: [buildUser('candidate', null, { name: 'Old' })], has_more: false, pending_count: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Old')).toBeNull();
    expect(screen.getByText('New')).toBeDefined();
  });

  it('loads more users after the ones shown', async () => {
    const offsets: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const offset = new URL(url, 'http://localhost').searchParams.get('offset');
        offsets.push(offset);
        const name = offset === '0' ? 'First' : 'Second';
        return Response.json({
          users: [buildUser('candidate', null, { id: name, name })],
          has_more: offset === '0',
          pending_count: 0,
        });
      })
    );
    renderUsers();
    fireEvent.click(await button('Load more'));
    expect(await screen.findByText('Second')).toBeDefined();
    expect(screen.getByText('First')).toBeDefined();
    expect(offsets).toEqual(['0', '1']);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('shows an error with a way to try again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Failed to load users' }, { status: 502 })));
    renderUsers();
    expect((await screen.findByRole('alert')).textContent).toContain('Failed to load users');
    stubApi([buildUser('candidate', null)]);
    fireEvent.click(await button('Try again'));
    expect(await screen.findByText('Alex')).toBeDefined();
  });
});
