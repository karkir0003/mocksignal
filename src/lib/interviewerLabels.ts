import type {
  InterviewerSeniority,
  InterviewerSource,
  InterviewerStatus,
  InterviewingExperience,
} from '../types';

/** Explains why a candidate is not an interviewer. Approved people have the interviewer role instead. */
export const CANDIDATE_STATUS_LABELS: Record<Exclude<InterviewerStatus, 'approved'>, string> = {
  pending: 'Application pending',
  denied: 'Application denied',
  revoked: 'Interviewer access removed',
};

export const SOURCE_LABELS: Record<InterviewerSource, string> = {
  in_app_banner: 'Applied in app',
  admin_manual: 'Added by admin',
};

export const SENIORITY_LABELS: Record<InterviewerSeniority, string> = {
  junior: 'Junior / Entry-Level (0–1 yrs)',
  mid: 'Mid-Level (2–4 yrs)',
  senior: 'Senior (5+ yrs)',
  staff_principal: 'Staff / Principal',
  engineering_manager: 'Engineering Manager',
};

export const EXPERIENCE_LABELS: Record<InterviewingExperience, string> = {
  none: 'None yet (first time interviewing)',
  informal: 'Peer / informal mocks only',
  light: 'Light company interviewing (1–5 interviews)',
  regular: 'Regular company interviewing (6–20 interviews)',
  extensive: 'Extensive interviewing (21+ interviews)',
};
