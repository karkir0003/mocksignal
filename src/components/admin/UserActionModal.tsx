import { useState } from 'react';
import { ConfirmModal } from '../common/ConfirmModal';
import { MAX_REASON_LENGTH } from '../../lib/constants';
import type { UserAction } from '../../lib/userActions';

interface UserActionModalProps {
  action: UserAction;
  userName: string;
  /** Applies the action. If it throws, the message is shown and the form stays open. */
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}

/** Confirms an action on a user and asks for the reason, which is always required. */
export function UserActionModal({ action, userName, onSubmit, onClose }: UserActionModalProps) {
  const [reason, setReason] = useState(action.defaultReason ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = reason.trim();
  const isTooLong = trimmed.length > MAX_REASON_LENGTH;

  const handleConfirm = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
    } catch (err: unknown) {
      setError((err as Error).message);
      setIsSaving(false);
    }
  };

  return (
    <ConfirmModal
      isOpen
      title={`${action.label}: ${userName}`}
      description={action.describe(userName)}
      confirmLabel={action.label}
      loadingLabel={action.loadingLabel}
      variant={action.variant}
      isLoading={isSaving}
      confirmDisabled={!trimmed || isTooLong}
      onConfirm={handleConfirm}
      onCancel={onClose}
    >
      <div className="mt-4">
        <label htmlFor="user-action-reason" className="block text-xs font-semibold text-slate-700">
          Reason (required)
        </label>
        <textarea
          id="user-action-reason"
          autoFocus
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={isSaving}
          aria-describedby="user-action-reason-count"
          className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-50"
        />
        <p
          id="user-action-reason-count"
          className={`text-right text-[11px] ${isTooLong ? 'font-semibold text-rose-600' : 'text-slate-500'}`}
        >
          {trimmed.length} / {MAX_REASON_LENGTH}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-xs font-medium text-rose-600">
            {error}
          </p>
        )}
      </div>
    </ConfirmModal>
  );
}
