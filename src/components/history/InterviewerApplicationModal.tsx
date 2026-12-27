import { useEffect, useState } from 'react';
import type { InterviewerSeniority, InterviewingExperience } from '../../types';
import { EXPERIENCE_LABELS, SENIORITY_LABELS } from '../../lib/interviewerLabels';
import { applyAsInterviewer, fetchInterviewTypes } from '../../lib/interviewerIntakeApi';
import { ConfirmModal } from '../common/ConfirmModal';

const LABEL_CLASS = 'block text-xs font-semibold text-slate-700';

interface SelectFieldProps<T extends string> {
  id: string;
  label: string;
  options: Record<T, string>;
  value: T | '';
  onChange: (value: T) => void;
  disabled: boolean;
}

function SelectField<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
  disabled,
}: SelectFieldProps<T>) {
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <select
        id={id}
        required
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        disabled={disabled}
        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-50"
      >
        <option value="" disabled>
          Choose one
        </option>
        {(Object.entries(options) as [T, string][]).map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

interface InterviewerApplicationModalProps {
  token: string | undefined;
  onApplied: () => void;
  onClose: () => void;
}

/** The three questions someone answers to become an interviewer. All are required. */
export function InterviewerApplicationModal({
  token,
  onApplied,
  onClose,
}: InterviewerApplicationModalProps) {
  const [seniority, setSeniority] = useState<InterviewerSeniority | ''>('');
  const [experience, setExperience] = useState<InterviewingExperience | ''>('');
  const [tracks, setTracks] = useState<string[]>([]);
  const [interviewTypes, setInterviewTypes] = useState<{ slug: string; name: string }[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    fetchInterviewTypes(token)
      .then((types) => {
        if (isCurrent) setInterviewTypes(types);
      })
      .catch(() => {
        if (isCurrent) {
          setError('Could not load the interview types. Close this form and try again.');
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [token]);

  const toggleTrack = (slug: string) =>
    setTracks((prev) => (prev.includes(slug) ? prev.filter((t) => t !== slug) : [...prev, slug]));

  const handleSubmit = async () => {
    if (!seniority || !experience) return;
    setIsSaving(true);
    setError(null);
    try {
      await applyAsInterviewer(token, { seniority, experience, tracks });
      onApplied();
    } catch (err: unknown) {
      setError((err as Error).message);
      setIsSaving(false);
    }
  };

  return (
    <ConfirmModal
      isOpen
      variant="primary"
      title="Apply to be an interviewer"
      description="All three questions are required. Only you and MockSignal admins can see your answers."
      confirmLabel="Submit application"
      loadingLabel="Submitting..."
      isLoading={isSaving}
      confirmDisabled={!seniority || !experience || tracks.length === 0}
      onConfirm={handleSubmit}
      onCancel={onClose}
    >
      <div className="mt-4 space-y-4">
        <SelectField
          id="application-seniority"
          label="What is your current seniority level?"
          options={SENIORITY_LABELS}
          value={seniority}
          onChange={setSeniority}
          disabled={isSaving}
        />
        <SelectField
          id="application-experience"
          label="How much interviewing experience do you have?"
          options={EXPERIENCE_LABELS}
          value={experience}
          onChange={setExperience}
          disabled={isSaving}
        />
        <fieldset disabled={isSaving}>
          <legend className={LABEL_CLASS}>
            Which interview types are you interested in running? Choose at least one.
          </legend>
          <div className="mt-1.5 space-y-1.5">
            {interviewTypes.map(({ slug, name }) => (
              <label key={slug} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={tracks.includes(slug)}
                  onChange={() => toggleTrack(slug)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            {error}
          </p>
        )}
      </div>
    </ConfirmModal>
  );
}
