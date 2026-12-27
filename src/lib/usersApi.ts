import type { UserList } from '../types';
import { requestJson } from './apiClient';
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
  return requestJson('/api/v1/users', `/api/v1/users?${qs}`, token);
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
    ? requestJson('/api/v1/interviewers/:userId', `/api/v1/interviewers/${id}`, token, init)
    : requestJson('/api/v1/users/:id/role', `/api/v1/users/${id}/role`, token, init);
}

export function resendInterviewerEmail(
  token: string | undefined,
  userId: string
): Promise<Pick<ChangeResult, 'notification'>> {
  return requestJson(
    '/api/v1/interviewers/:userId/notification',
    `/api/v1/interviewers/${encodeURIComponent(userId)}/notification`,
    token,
    { method: 'POST' }
  );
}
