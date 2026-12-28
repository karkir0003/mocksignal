import { useEffect, useState } from 'react';
import { ArrowRight, Clock, UserPlus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { trackEvent } from '../../lib/analytics';
import { fetchMyInterviewerStatus, type MyInterviewerStatus } from '../../lib/interviewerIntakeApi';
import { InterviewerApplicationModal } from './InterviewerApplicationModal';

const INVITATIONS = {
  history: {
    heading: 'Want to run mock interviews on MockSignal?',
    text: 'Apply in 30 seconds.',
  },
  scorecard: {
    heading: 'Give someone else feedback this useful.',
    text: 'Run mock interviews on MockSignal. Apply in 30 seconds.',
  },
};

const CLOSED_MESSAGES = {
  denied: "Your interviewer application wasn't approved.",
  revoked: 'You no longer have interviewer access.',
};

interface InterviewerIntakeProps {
  /** The page it is on. A scorecard leaves out the support link and closed applications. */
  source: 'history' | 'scorecard';
}

/** Invites a candidate to become an interviewer, or shows where their application stands. */
export function InterviewerIntake({ source }: InterviewerIntakeProps) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [data, setData] = useState<MyInterviewerStatus | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);

  useEffect(() => {
    if (!token) return;
    let isCurrent = true;
    fetchMyInterviewerStatus(token)
      .then((result) => {
        if (isCurrent) setData(result);
      })
      // Not essential to this page, so nothing is shown if it fails
      .catch((err: unknown) => console.error('Failed to load interviewer status:', err));
    return () => {
      isCurrent = false;
    };
  }, [token]);

  if (!data) return null;
  const status = data.interviewer?.status;
  const isClosed = status === 'denied' || status === 'revoked';
  if (source === 'scorecard' && isClosed) return null;

  const openForm = () => {
    trackEvent('interviewer_banner_clicked', { intake_source: source });
    setIsFormOpen(true);
  };

  const handleApplied = () => {
    trackEvent('interviewer_application_submitted', { intake_source: source });
    setData({ ...data, interviewer: { status: 'pending' } });
    setIsFormOpen(false);
  };

  return (
    <div className="space-y-2">
      {!status && (
        <section
          aria-label="Become an interviewer"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-blue-200 bg-blue-50 p-5"
        >
          <div className="flex items-center gap-3">
            <UserPlus className="h-5 w-5 shrink-0 text-blue-600" />
            <div>
              <p className="text-base font-bold text-slate-900">{INVITATIONS[source].heading}</p>
              <p className="text-sm text-slate-700">{INVITATIONS[source].text}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={openForm}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            <span>Become an interviewer</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      )}

      {status === 'pending' && (
        <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <Clock className="h-4 w-4 shrink-0" />
          <span>
            <strong>Interviewer application under review.</strong> We'll email you when it has been
            reviewed.
          </span>
        </p>
      )}

      <p className="text-xs text-slate-500">
        {isClosed && `${CLOSED_MESSAGES[status]} `}
        {source === 'history' && data.support_email && (
          <>
            Questions?{' '}
            <a
              href={`mailto:${data.support_email}`}
              className="font-semibold text-blue-600 hover:text-blue-700"
            >
              Contact support
            </a>
          </>
        )}
      </p>

      {isFormOpen && (
        <InterviewerApplicationModal
          token={token}
          onApplied={handleApplied}
          onClose={() => setIsFormOpen(false)}
        />
      )}
    </div>
  );
}
