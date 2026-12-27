export type UserRole = 'admin' | 'interviewer' | 'candidate';

export type HireabilityVerdict = 'No Hire' | 'Partial Hire' | 'Hire' | 'Strong Hire';

export interface Profile {
  id: string;
  email: string;
  role: UserRole;
  created_at: string;
  /** Null until the user verifies their email. */
  email_confirmed_at: string | null;
}

export type InterviewerStatus = 'pending' | 'approved' | 'denied' | 'revoked';

export type InterviewerSource = 'in_app_banner' | 'admin_manual';

export type InterviewerSeniority = 'junior' | 'mid' | 'senior' | 'staff_principal' | 'engineering_manager';

export type InterviewingExperience = 'none' | 'informal' | 'light' | 'regular' | 'extensive';

export interface Interviewer {
  id: string;
  user_id: string;
  status: InterviewerStatus;
  source: InterviewerSource;
  /** Null when an admin added them directly. */
  seniority: InterviewerSeniority | null;
  /** Null when an admin added them directly. */
  experience: InterviewingExperience | null;
  /** Interview type slugs. */
  tracks: string[];
  reviewed_by: string | null;
  reviewed_at: string | null;
  /** Reason for the latest decision */
  review_reason: string | null;
  notification_status: 'none' | 'sent' | 'failed';
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A user as admins see them in the user list. */
export interface UserSummary {
  id: string;
  email: string;
  /** From their account, or else their scorecards. */
  name: string | null;
  role: UserRole;
  created_at: string;
  email_verified: boolean;
  /** Null if they never applied and were never an interviewer. */
  interviewer: Interviewer | null;
}

export interface UserList {
  users: UserSummary[];
  has_more: boolean;
  pending_count: number;
}

export interface Candidate {
  id: string;
  email: string;
  full_name: string;
  created_at: string;
}

export interface InterviewType {
  id: string;
  slug: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export type RubricScaleValue =
  | string
  | {
      description: string;
      example?: string;
    };

export type RubricScaleDescriptions = Record<string, RubricScaleValue>;

export interface RubricCriterion {
  id: string;
  interview_type_id: string;
  criterion_key: string;
  label: string;
  scale_descriptions: RubricScaleDescriptions;
  display_order: number;
  is_active: boolean;
}

export interface Question {
  id: string;
  interview_type_id: string;
  title: string;
  is_active: boolean;
}

export interface Evaluation {
  id: string;
  public_token: string;
  candidate_id: string;
  interview_type_id: string;
  question_id?: string | null;
  interview_type_name: string;
  question_title: string;
  hireability: HireabilityVerdict;
  overall_feedback: string;
  interviewed_at: string;
  created_at: string;
}

export interface EvaluationScore {
  id: string;
  evaluation_id: string;
  criterion_key: string;
  criterion_label: string;
  score: number;
  justification: string;
  display_order: number;
}

export interface PublicScorecardScore {
  criterion_key: string;
  criterion_label: string;
  score: number;
  justification: string;
  scale_descriptions?: RubricScaleDescriptions;
}

export interface PublicScorecard {
  id: string;
  candidate_name: string;
  interview_type_id?: string;
  interview_type_name: string;
  question_title: string;
  hireability: HireabilityVerdict;
  overall_feedback: string;
  interviewed_at: string;
  scores: PublicScorecardScore[];
}

export interface EvaluationWithScores extends Evaluation {
  evaluation_scores: EvaluationScore[];
  candidates?: Candidate;
}

export interface AdminPastEvaluation {
  id: string;
  public_token: string;
  interview_type_name: string;
  question_title: string;
  hireability: HireabilityVerdict;
  interviewed_at: string;
  candidates?: Pick<Candidate, 'full_name' | 'email'> | null;
}

export interface EvaluationFormCriterionState {
  criterion_key: string;
  criterion_label: string;
  score: number;
  justification: string;
  display_order: number;
  scale_descriptions: RubricScaleDescriptions;
}

export interface EvaluationFormData {
  candidate_name: string;
  candidate_email: string;
  interview_date: string;
  interview_type_id: string;
  question_mode: 'select' | 'new';
  selected_question_id: string;
  custom_question_title: string;
  save_question_to_bank: boolean;
  criteria: Record<string, EvaluationFormCriterionState>;
  hireability: HireabilityVerdict;
  overall_feedback: string;
}

export interface InterviewType {
  id: string;
  slug: string;
  name: string;
  display_order: number;
}

