import { useState } from 'react';
import { ConfirmModal } from '../common/ConfirmModal';
import { MAX_REASON_LENGTH } from '../../lib/constants';
import type { UserAction } from '../../lib/userActions';

const OTHER = 'other';
const FIELD_CLASS =
  'mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-50';

interface UserActionModalProps {
  action: UserAction;
  userName: string;
  /** Applies the action. If it throws, the message is shown and the form stays open. */
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}

/** Confirms an action on a user and asks for the reason, which is always required. */
export function UserActionModal({ action, userName, onSubmit, onClose }: UserActionModalProps) {
  const { commonReasons } = action;
  // Without common reasons, the admin always writes their own
  const [choice, setChoice] = useState(commonReasons ? '' : OTHER);
  const [customReason, setCustomReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCustom = choice === OTHER;
  const reason = isCustom ? customReason.trim() : choice;
  const isTooLong = reason.length > MAX_REASON_LENGTH;

  const handleConfirm = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await onSubmit(reason);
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
      confirmDisabled={!reason || isTooLong}
      onConfirm={handleConfirm}
      onCancel={onClose}
    >
      <div className="mt-4">
        <label
          htmlFor={commonReasons ? 'user-action-choice' : 'user-action-reason'}
          className="block text-xs font-semibold text-slate-700"
        >
          Reason (required)
        </label>
        {commonReasons && (
          <select
            id="user-action-choice"
            autoFocus
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={isSaving}
            className={FIELD_CLASS}
          >
            <option value="" disabled>
              Choose a reason
            </option>
            {commonReasons.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
            <option value={OTHER}>Other</option>
          </select>
        )}
        {isCustom && (
          <>
            <textarea
              id="user-action-reason"
              aria-label={commonReasons ? 'Your reason' : undefined}
              autoFocus
              rows={3}
              value={customReason}
              onChange={(e) => setCustomReason(e.target.value)}
              disabled={isSaving}
              aria-describedby="user-action-reason-count"
              className={FIELD_CLASS}
            />
            <p
              id="user-action-reason-count"
              className={`text-right text-[11px] ${isTooLong ? 'font-semibold text-rose-600' : 'text-slate-500'}`}
            >
              {reason.length} / {MAX_REASON_LENGTH}
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="mt-1 text-xs font-medium text-rose-600">
            {error}
          </p>
        )}
      </div>
    </ConfirmModal>
  );
}
