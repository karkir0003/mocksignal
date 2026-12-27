import type { UserList } from '../types';
import { fetchApi } from './apiClient';
import type { UserAction } from './userActions';

const PAGE_SIZE = 50;

export const USER_FILTERS = [
  { id: 'all', label: 'All Users' },
  { id: 'pending', label: 'Pending' },
  { id: 'interviewers', label: 'Interviewers' },
  { id: 'denied', label: 'Denied' },
] as const;

export type UserFilterId = (typeof USER_FILTERS)[number]['id'];

export interface ChangeResult {
  changed: boolean;
  /** Missing when nothing changed. `simulated` means no email was sent, as in local development. */
  notification?: 'sent' | 'failed' | 'simulated';
}

async function request<T>(
  route: string,
  url: string,
  token: string | undefined,
  init: RequestInit = {}
): Promise<T> {
  if (!token) throw new Error('Please sign in again.');
  const res = await fetchApi(route, url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Something went wrong. Please try again.');
  return body;
}

export function fetchUsers(
  token: string | undefined,
  params: { filter: UserFilterId; search: string; offset: number }
): Promise<UserList> {
  const qs = new URLSearchParams({
    filter: params.filter,
    limit: String(PAGE_SIZE),
    offset: String(params.offset),
  });
  if (params.search) qs.set('search', params.search);
  return request('/api/v1/users', `/api/v1/users?${qs}`, token);
}

/** Applies an action, using the review endpoint for applications and the role endpoint otherwise. */
export function applyUserAction(
  token: string | undefined,
  userId: string,
  action: UserAction,
  reason: string
): Promise<ChangeResult> {
  const init = { method: 'PATCH', body: JSON.stringify({ ...action.change, reason }) };
  const id = encodeURIComponent(userId);
  return 'decision' in action.change
    ? request('/api/v1/interviewers/:userId', `/api/v1/interviewers/${id}`, token, init)
    : request('/api/v1/users/:id/role', `/api/v1/users/${id}/role`, token, init);
}

export function resendInterviewerEmail(
  token: string | undefined,
  userId: string
): Promise<Pick<ChangeResult, 'notification'>> {
  return request(
    '/api/v1/interviewers/:userId/notification',
    `/api/v1/interviewers/${encodeURIComponent(userId)}/notification`,
    token,
    { method: 'POST' }
  );
}
