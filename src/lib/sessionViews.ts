/**
 * A user can be both a candidate and interviewer, so we need to distinguish between
 * feedback given to another user vs. feedback received.
 * 
 * Candidates receive feedback while interviewers can both give feedback and receive feedback. This allows for 
 * a user to be both a candidate and interviewer   
 */
export type SessionViewType = 'submitted' | 'received';

export interface SessionView {
  type: SessionViewType;
  path: string;
  label: string;
  /** Admins see every session here, not only the ones they graded. */
  adminLabel?: string;
  pageTitle: string;
  heading: string;
  description: string;
  loadingMessage: string;
  emptyMessage: string;
}

/** The two lists on My Sessions. Graders can open both; candidates only see `received`. */
export const SESSION_VIEWS: Record<SessionViewType, SessionView> = {
  submitted: {
    type: 'submitted',
    path: '/history?view=submitted',
    label: 'Feedback I submitted',
    adminLabel: 'All sessions',
    pageTitle: 'Conducted Sessions — MockSignal',
    heading: 'Conducted Interview Sessions',
    description:
      'Search conducted sessions or select a candidate to inspect candidate-level stats.',
    loadingMessage: 'Loading conducted interview sessions...',
    emptyMessage:
      'Once an evaluation is published from the grading dashboard, sessions will appear here.',
  },
  received: {
    type: 'received',
    path: '/history?view=received',
    label: 'Feedback I received',
    pageTitle: 'My Mock Interviews — MockSignal',
    heading: 'Mock Interview Progression',
    description:
      'Track your calibrated rubric scores, feedback history, and technical growth over time.',
    loadingMessage: 'Retrieving your mock interview history...',
    emptyMessage: 'Once an interviewer publishes a scorecard for you, it will appear here.',
  },
};

/** Picks the view named in `?view=`. Graders start on `submitted`; candidates always get `received`. */
export function getSessionView(canGrade: boolean, viewParam: string | null): SessionView {
  if (!canGrade) return SESSION_VIEWS.received;
  return Object.values(SESSION_VIEWS).find(({ type }) => type === viewParam) ?? SESSION_VIEWS.submitted;
}
