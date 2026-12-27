import { Loader2, Mail } from 'lucide-react';
import type { UserSummary } from '../../types';
import { RoleBadge } from '../common/Badges';
import {
  CANDIDATE_STATUS_LABELS,
  EXPERIENCE_LABELS,
  SENIORITY_LABELS,
  SOURCE_LABELS,
} from '../../lib/interviewerLabels';
import { getUserActions, type UserAction } from '../../lib/userActions';

/** What the role alone does not say: how an interviewer joined, or where a candidate's application stands. */
function getRoleNote({ role, interviewer }: UserSummary): string | null {
  if (!interviewer || role === 'admin') return null;
  if (role === 'interviewer') return SOURCE_LABELS[interviewer.source];
  return interviewer.status === 'approved' ? null : CANDIDATE_STATUS_LABELS[interviewer.status];
}

interface UserRowProps {
  user: UserSummary;
  /** Interview type names by slug. */
  trackNames: Record<string, string>;
  isResending: boolean;
  onAction: (action: UserAction) => void;
  onResend: () => void;
}

export function UserRow({ user, trackNames, isResending, onAction, onResend }: UserRowProps) {
  const { interviewer } = user;
  const roleNote = getRoleNote(user);
  const actions = getUserActions(user);
  const isBlocked = (action: UserAction) => action.needsVerifiedEmail && !user.email_verified;

  return (
    <tr className="align-top hover:bg-slate-50/80 transition">
      <td className="py-3.5 px-4">
        <span className="block font-semibold text-slate-900">{user.name ?? '—'}</span>
        <span className="block text-[11px] text-slate-500">{user.email}</span>
        {!user.email_verified && (
          <span className="block text-[11px] font-semibold text-amber-700">Email not verified</span>
        )}
      </td>

      <td className="py-3.5 px-4 whitespace-nowrap">
        <RoleBadge role={user.role} />
        {roleNote && (
          <span
            className={`mt-1 block text-[11px] ${
              interviewer?.status === 'pending' ? 'font-semibold text-amber-700' : 'text-slate-500'
            }`}
          >
            {roleNote}
          </span>
        )}
        {roleNote && interviewer?.review_reason && (
          <span
            title={interviewer.review_reason}
            className="mt-0.5 line-clamp-2 max-w-48 whitespace-normal break-words text-[11px] italic text-slate-500"
          >
            “{interviewer.review_reason}”
          </span>
        )}
      </td>

      <td className="py-3.5 px-4 text-slate-700">
        {interviewer?.seniority && (
          <span className="block">{SENIORITY_LABELS[interviewer.seniority]}</span>
        )}
        {interviewer?.experience && (
          <span className="block text-[11px] text-slate-500">
            {EXPERIENCE_LABELS[interviewer.experience]}
          </span>
        )}
        {!interviewer?.seniority && !interviewer?.experience && (
          <span className="text-slate-400">—</span>
        )}
      </td>

      <td className="py-3.5 px-4 text-slate-700">
        {interviewer?.tracks.length ? (
          interviewer.tracks.map((slug) => trackNames[slug] ?? slug).join(', ')
        ) : (
          <span className="text-slate-400">—</span>
        )}
      </td>

      <td className="py-3.5 px-4">
        <div className="flex flex-wrap justify-end gap-2">
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={() => onAction(action)}
              disabled={isBlocked(action)}
              className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                action.variant === 'danger'
                  ? 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                  : 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              {action.label}
            </button>
          ))}
        </div>
        {actions.some(isBlocked) && (
          <p className="mt-1 text-right text-[11px] text-slate-500">
            They must verify their email first.
          </p>
        )}
        {interviewer?.notification_status === 'failed' && (
          <div className="mt-2 flex items-center justify-end gap-2 whitespace-nowrap">
            <span className="text-[11px] font-semibold text-rose-700">Email failed</span>
            <button
              type="button"
              onClick={onResend}
              disabled={isResending}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 disabled:opacity-50"
            >
              {isResending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mail className="h-3.5 w-3.5" />
              )}
              Resend email
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}
