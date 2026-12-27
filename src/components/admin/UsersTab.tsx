import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Search } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { InterviewType, UserSummary } from '../../types';
import { trackEvent } from '../../lib/analytics';
import type { UserAction } from '../../lib/userActions';
import {
  applyUserAction,
  fetchUsers,
  resendInterviewerEmail,
  USER_FILTERS,
  type ChangeResult,
} from '../../lib/usersApi';
import { useToast } from '../common/Toast';
import { UserActionModal } from './UserActionModal';
import { UserRow } from './UserRow';

const SEARCH_DELAY_MS = 300;
const COLUMNS = ['User', 'Role', 'Background', 'Interested in'];

const EMAIL_RESULTS: Record<NonNullable<ChangeResult['notification']>, string> = {
  sent: 'They were emailed.',
  simulated: 'Email simulated: no real email was sent.',
  failed: 'The change was saved, but the email failed. Use Resend email to try again.',
};

const displayName = (user: UserSummary) => user.name ?? user.email;

export function UsersTab({ interviewTypes }: { interviewTypes: InterviewType[] }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { success, error: showError, info } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = USER_FILTERS.find(({ id }) => id === searchParams.get('filter'))?.id ?? 'all';

  // Kept out of the URL, because page URLs are sent to analytics and a search can be a name or email
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ user: UserSummary; action: UserAction } | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const latestRequest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  /** Loads a page of users. The first page replaces the list, and later pages are added to it. */
  const loadUsers = useCallback(
    async (offset = 0) => {
      const requestId = ++latestRequest.current;
      setIsLoading(true);
      setLoadError(null);
      try {
        const list = await fetchUsers(token, { filter, search, offset });
        // A newer filter or search has replaced this one
        if (requestId !== latestRequest.current) return;
        setUsers((prev) => (offset === 0 ? list.users : [...prev, ...list.users]));
        setHasMore(list.has_more);
        setPendingCount(list.pending_count);
      } catch (err: unknown) {
        if (requestId === latestRequest.current) setLoadError((err as Error).message);
      } finally {
        if (requestId === latestRequest.current) setIsLoading(false);
      }
    },
    [token, filter, search]
  );

  // Lets a finished action refresh the list on screen, even if the filter changed while it was running
  const reload = useRef(loadUsers);

  useEffect(() => {
    reload.current = loadUsers;
    setUsers([]);
    void loadUsers();
  }, [loadUsers]);

  const selectFilter = (id: string) => {
    const params = new URLSearchParams(searchParams);
    if (id === 'all') params.delete('filter');
    else params.set('filter', id);
    setSearchParams(params);
  };

  const handleSubmit = async (reason: string) => {
    if (!selected) return;
    const { user, action } = selected;
    const result = await applyUserAction(token, user.id, action, reason);

    if (!result.changed) {
      info('Nothing changed', `${displayName(user)} was already updated.`);
    } else {
      if ('decision' in action.change) {
        trackEvent('interviewer_application_reviewed', { decision: action.change.decision });
      }
      const notify = result.notification === 'failed' ? info : success;
      notify(action.doneTitle, result.notification && EMAIL_RESULTS[result.notification]);
    }
    setSelected(null);
    void reload.current();
  };

  const handleResend = async (user: UserSummary) => {
    setResendingId(user.id);
    try {
      const { notification } = await resendInterviewerEmail(token, user.id);
      success('Email resent', notification && EMAIL_RESULTS[notification]);
    } catch (err: unknown) {
      showError('Could not resend the email', (err as Error).message);
    } finally {
      setResendingId(null);
    }
    void reload.current();
  };

  const trackNames = Object.fromEntries(interviewTypes.map(({ slug, name }) => [slug, name]));

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter users">
          {USER_FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => selectFilter(id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition ${
                filter === id
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {label}
              {id === 'pending' && pendingCount > 0 && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                  {pendingCount}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="Search users"
            maxLength={100}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <span>Could not load users. {loadError}</span>
          <button type="button" onClick={() => void loadUsers()} className="font-semibold underline">
            Try again
          </button>
        </div>
      )}

      {users.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                {COLUMNS.map((column) => (
                  <th key={column} className="px-4 py-3">
                    {column}
                  </th>
                ))}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  trackNames={trackNames}
                  isResending={resendingId === user.id}
                  onAction={(action) => setSelected({ user, action })}
                  onResend={() => void handleResend(user)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {users.length === 0 && !isLoading && !loadError && (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm text-slate-600">
          {search
            ? 'No users match your search.'
            : filter === 'pending'
              ? 'No applications are waiting for review.'
              : 'No users here yet.'}
        </p>
      )}

      {isLoading && (
        <div role="status" className="flex justify-center py-4">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          <span className="sr-only">Loading users...</span>
        </div>
      )}

      {hasMore && !isLoading && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => void loadUsers(users.length)}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Load more
          </button>
        </div>
      )}

      {selected && (
        <UserActionModal
          action={selected.action}
          userName={displayName(selected.user)}
          onSubmit={handleSubmit}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
