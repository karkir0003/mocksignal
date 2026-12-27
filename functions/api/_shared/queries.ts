import type { HistoryEvaluation } from '../../../src/lib/candidateStats';
import type {
  Interviewer,
  InterviewerSeniority,
  InterviewingExperience,
  RubricCriterion,
  UserList,
} from '../../../src/types';
import { normalizeQuestionTitle } from '../../../src/lib/questionTitle';
import type { getSupabaseConfig } from './env';
import { fetchSupabaseJson } from './supabase';

type SupabaseConfig = NonNullable<ReturnType<typeof getSupabaseConfig>>;

/**
 * Fetches evaluations where the authenticated user is the candidate.
 * Callers only see their own candidate sessions.
 */
export function getCandidateHistory(
  config: SupabaseConfig,
  params: { token: string; email: string }
) {
  const qs = new URLSearchParams({
    select: [
      'id',
      'public_token',
      'candidate_id',
      'interview_type_name',
      'question_title',
      'hireability',
      'interviewed_at',
      'created_at',
      'evaluation_scores(criterion_key,criterion_label,score)',
      'candidates!inner()',
    ].join(','),
    // Exact match: `ilike` would treat `_` in an email as a wildcard. Stored emails are normalized.
    'candidates.email': `eq.${params.email.trim().toLowerCase()}`,
    order: 'interviewed_at.desc,created_at.desc',
  });

  return fetchSupabaseJson<HistoryEvaluation[]>(config, `/rest/v1/evaluations?${qs.toString()}`, {
    token: params.token,
  });
}

export interface StaffEvaluation {
  id: string;
  public_token: string;
  candidate_id: string;
  interview_type_name: string;
  question_title: string;
  hireability: string;
  interviewed_at: string | null;
  created_at: string;
  candidates: {
    id: string;
    full_name: string;
    email: string;
  } | null;
  evaluation_scores: {
    criterion_key: string;
    criterion_label: string;
    score: number;
  }[];
}

export interface EvaluationsQueryParams {
  token: string;
  limit: number;
  offset: number;
  interviewerId?: string;
}

/**
 * Fetches evaluations across candidates for staff dashboards.
 * When `interviewerId` is provided, scopes results to the interviewer's data.
 * Requests `limit + 1` rows so callers can compute `has_more` without a COUNT query.
 */
export function getInterviewerEvaluations(
  config: SupabaseConfig,
  params: EvaluationsQueryParams
) {
  const qs = new URLSearchParams({
    select: [
      'id',
      'public_token',
      'candidate_id',
      'interview_type_name',
      'question_title',
      'hireability',
      'interviewed_at',
      'created_at',
      'candidates(id,full_name,email)',
      'evaluation_scores(criterion_key,criterion_label,score)',
    ].join(','),
    order: 'interviewed_at.desc,created_at.desc',
    limit: String(params.limit + 1),
    offset: String(params.offset),
  });

  if (params.interviewerId) {
    qs.set('interviewer_id', `eq.${params.interviewerId}`);
  }

  return fetchSupabaseJson<StaffEvaluation[]>(
    config,
    `/rest/v1/evaluations?${qs.toString()}`,
    { token: params.token }
  );
}

export interface InterviewTypeRow {
  id: string;
  slug: string;
  name: string;
  display_order: number;
}

/**
 * Fetches active interview types supported by MockSignal, ordered by display_order.
 * Used by the grading and question bank pages, and by the form to become an interviewer.
 */
export function getInterviewTypes(
  config: SupabaseConfig,
  params: { token: string }
) {
  const qs = new URLSearchParams({
    select: [
      'id',
      'slug',
      'name',
      'display_order',
    ].join(','),
    is_active: 'eq.true',
    order: 'display_order.asc',
  });

  return fetchSupabaseJson<InterviewTypeRow[]>(
    config,
    `/rest/v1/interview_types?${qs.toString()}`,
    { token: params.token }
  );
}

export interface QuestionRow {
  id: string;
  interview_type_id: string;
  title: string;
  is_active?: boolean;
}

/**
 * Fetches active questions ordered alphabetically by title.
 * Used by the Grade Interview and Question Bank tabs.
 */
export function getActiveQuestions(
  config: SupabaseConfig,
  params: { token: string }
) {
  const qs = new URLSearchParams({
    select: [
      'id',
      'interview_type_id',
      'title',
    ].join(','),
    is_active: 'eq.true',
    order: 'title.asc',
  });

  return fetchSupabaseJson<QuestionRow[]>(
    config,
    `/rest/v1/questions?${qs.toString()}`,
    { token: params.token }
  );
}

/**
 * Looks up a question by track and title, ignoring case and including inactive rows.
 * Used to reactivate an inactive question instead of failing on uniqueness.
 */
export async function findQuestionByTrackAndTitle(
  config: SupabaseConfig,
  params: { token: string; interviewTypeId: string; title: string }
) {
  const qs = new URLSearchParams({
    select: ['id', 'interview_type_id', 'title', 'is_active'].join(','),
    interview_type_id: `eq.${params.interviewTypeId}`,
    title: `ilike.${params.title.replace(/[\\%_]/g, '\\$&')}`,
  });

  const res = await fetchSupabaseJson<QuestionRow[]>(
    config,
    `/rest/v1/questions?${qs.toString()}`,
    { token: params.token }
  );

  // PostgREST always treats `*` as a wildcard in `ilike`, so confirm the match here.
  const target = normalizeQuestionTitle(params.title);
  return {
    ...res,
    data: res.data?.filter((q) => normalizeQuestionTitle(q.title) === target) ?? null,
  };
}

export interface CreateQuestionInput {
  interview_type_id: string;
  title: string;
}

export interface UpdateQuestionInput {
  interview_type_id?: string;
  title?: string;
  is_active?: boolean;
}

/**
 * Inserts a new active question and returns the created row.
 */
export function createQuestion(
  config: SupabaseConfig,
  params: { token: string; input: CreateQuestionInput }
) {
  const qs = new URLSearchParams({
    select: ['id', 'interview_type_id', 'title'].join(','),
  });

  return fetchSupabaseJson<QuestionRow[]>(
    config,
    `/rest/v1/questions?${qs.toString()}`,
    {
      method: 'POST',
      token: params.token,
      headers: { Prefer: 'return=representation' },
      body: {
        interview_type_id: params.input.interview_type_id,
        title: params.input.title,
        is_active: true,
      },
    }
  );
}

/**
 * Updates fields on an existing question by ID and returns the updated row.
 */
export function updateQuestion(
  config: SupabaseConfig,
  params: { token: string; id: string; input: UpdateQuestionInput }
) {
  const qs = new URLSearchParams({
    id: `eq.${params.id}`,
    select: ['id', 'interview_type_id', 'title'].join(','),
  });

  return fetchSupabaseJson<QuestionRow[]>(
    config,
    `/rest/v1/questions?${qs.toString()}`,
    {
      method: 'PATCH',
      token: params.token,
      headers: { Prefer: 'return=representation' },
      body: params.input,
    }
  );
}

/**
 * Soft-deletes a question by setting `is_active = false` so historical evaluations stay intact.
 */
export function deleteQuestion(
  config: SupabaseConfig,
  params: { token: string; id: string }
) {
  const qs = new URLSearchParams({
    id: `eq.${params.id}`,
    select: ['id'].join(','),
  });

  return fetchSupabaseJson<{ id: string }[]>(
    config,
    `/rest/v1/questions?${qs.toString()}`,
    {
      method: 'PATCH',
      token: params.token,
      headers: { Prefer: 'return=representation' },
      body: { is_active: false },
    }
  );
}

export interface UpdateRubricCriterionInput {
  label?: string;
  display_order?: number;
  scale_descriptions?: Record<string, unknown>;
}

/**
 * Updates an existing rubric criterion by ID using the caller's JWT.
 * Requests `Prefer: return=representation` so PostgREST returns the updated row.
 */
export function updateRubricCriterion(
  config: SupabaseConfig,
  params: { token: string; id: string; input: UpdateRubricCriterionInput }
) {
  const qs = new URLSearchParams({
    id: `eq.${params.id}`,
    select: [
      'id',
      'interview_type_id',
      'criterion_key',
      'label',
      'scale_descriptions',
      'display_order',
      'is_active',
    ].join(','),
  });

  return fetchSupabaseJson<RubricCriterion[]>(
    config,
    `/rest/v1/rubric_criteria?${qs.toString()}`,
    {
      method: 'PATCH',
      token: params.token,
      headers: { Prefer: 'return=representation' },
      body: params.input,
    }
  );
}

export interface SubmitEvaluationScoreInput {
  criterion_key: string;
  score: number;
  justification: string;
}

export interface SubmitEvaluationInput {
  candidate_email: string;
  candidate_name: string;
  interview_type_id: string;
  question_id: string | null;
  question_title: string | null;
  save_question_to_bank: boolean;
  hireability: 'No Hire' | 'Partial Hire' | 'Hire' | 'Strong Hire';
  overall_feedback: string;
  interviewed_at: string | null;
  scores: SubmitEvaluationScoreInput[];
}

export interface SubmitEvaluationResult {
  evaluation_id: string;
  public_token: string;
  candidate_id: string;
  question_id: string | null;
  question_created: boolean;
}

/**
 * Calls the atomic `public.submit_evaluation` Postgres RPC using the caller's JWT.
 * Database-level auth and role checks enforce defense-in-depth alongside Worker checks.
 */
export function submitEvaluation(
  config: SupabaseConfig,
  params: { token: string; input: SubmitEvaluationInput }
) {
  const { input } = params;
  return fetchSupabaseJson<SubmitEvaluationResult>(
    config,
    '/rest/v1/rpc/submit_evaluation',
    {
      method: 'POST',
      token: params.token,
      body: {
        p_candidate_email: input.candidate_email,
        p_candidate_name: input.candidate_name,
        p_interview_type_id: input.interview_type_id,
        p_question_id: input.question_id,
        p_question_title: input.question_title,
        p_save_question_to_bank: input.save_question_to_bank,
        p_hireability: input.hireability,
        p_overall_feedback: input.overall_feedback,
        p_interviewed_at: input.interviewed_at,
        p_scores: input.scores,
      },
    }
  );
}

export interface SetUserRoleInput {
  user_id: string;
  role: 'candidate' | 'interviewer';
  reason: string;
}

export interface SetUserRoleResult {
  user_id: string;
  role: 'candidate' | 'interviewer';
  /** False when the user already had this role. */
  changed: boolean;
}

/**
 * Calls the `public.set_user_role` Postgres RPC using the caller's JWT.
 * It repeats the admin check and records the change in `role_change_audit`.
 */
export function setUserRole(
  config: SupabaseConfig,
  params: { token: string; input: SetUserRoleInput }
) {
  const { input } = params;
  return fetchSupabaseJson<SetUserRoleResult>(config, '/rest/v1/rpc/set_user_role', {
    method: 'POST',
    token: params.token,
    body: { p_user_id: input.user_id, p_role: input.role, p_reason: input.reason },
  });
}

export interface ApplyAsInterviewerInput {
  seniority: InterviewerSeniority;
  experience: InterviewingExperience;
  /** Interview type slugs. */
  tracks: string[];
}

/**
 * Calls the `public.apply_as_interviewer` Postgres RPC using the caller's JWT, and returns no data.
 * It checks that the caller is a verified candidate, and sets the status and source itself.
 */
export function applyAsInterviewer(
  config: SupabaseConfig,
  params: { token: string; input: ApplyAsInterviewerInput }
) {
  const { input } = params;
  return fetchSupabaseJson<null>(config, '/rest/v1/rpc/apply_as_interviewer', {
    method: 'POST',
    token: params.token,
    body: {
      p_seniority: input.seniority,
      p_experience: input.experience,
      p_tracks: input.tracks,
    },
  });
}

/**
 * Fetches the status of one user's interviewer record. Admins can read every record, so this filters by user.
 */
export function getInterviewerStatus(
  config: SupabaseConfig,
  params: { token: string; userId: string }
) {
  const qs = new URLSearchParams({ select: 'status', user_id: `eq.${params.userId}` });
  return fetchSupabaseJson<Pick<Interviewer, 'status'>[]>(
    config,
    `/rest/v1/interviewers?${qs.toString()}`,
    { token: params.token }
  );
}

export interface ReviewApplicationInput {
  user_id: string;
  decision: 'approved' | 'denied';
  reason: string;
}

export interface ReviewApplicationResult {
  user_id: string;
  /** Only returned when approving. */
  role?: 'interviewer';
  /** False when this decision was already made. */
  changed: boolean;
}

/**
 * Calls the `public.approve_interviewer` Postgres RPC using the caller's JWT. It repeats the admin check.
 */
export function reviewApplication(
  config: SupabaseConfig,
  params: { token: string; input: ReviewApplicationInput }
) {
  const { input } = params;
  return fetchSupabaseJson<ReviewApplicationResult>(config, '/rest/v1/rpc/approve_interviewer', {
    method: 'POST',
    token: params.token,
    body: { p_user_id: input.user_id, p_decision: input.decision, p_reason: input.reason },
  });
}

export interface InterviewerContact
  extends Pick<Interviewer, 'status' | 'review_reason' | 'notification_status'> {
  email: string;
  /** From their account, or else their scorecards. */
  name: string | null;
}

/**
 * Calls the `public.get_interviewer_contact` Postgres RPC using the caller's JWT. It repeats the admin check.
 */
export function getInterviewerContact(
  config: SupabaseConfig,
  params: { token: string; userId: string }
) {
  return fetchSupabaseJson<InterviewerContact>(config, '/rest/v1/rpc/get_interviewer_contact', {
    method: 'POST',
    token: params.token,
    body: { p_user_id: params.userId },
  });
}

/**
 * Calls the `public.record_interviewer_notification` Postgres RPC using the caller's JWT.
 */
export function recordInterviewerNotification(
  config: SupabaseConfig,
  params: { token: string; userId: string; status: 'sent' | 'failed' }
) {
  return fetchSupabaseJson<unknown>(config, '/rest/v1/rpc/record_interviewer_notification', {
    method: 'POST',
    token: params.token,
    body: { p_user_id: params.userId, p_status: params.status },
  });
}

export const USER_FILTERS = ['all', 'pending', 'interviewers', 'denied'] as const;

export type UserFilter = (typeof USER_FILTERS)[number];

export interface ListUsersParams {
  token: string;
  filter: UserFilter;
  search: string | null;
  limit: number;
  offset: number;
}

/**
 * Calls the `public.list_users` Postgres RPC using the caller's JWT. It repeats the admin check.
 */
export function listUsers(config: SupabaseConfig, params: ListUsersParams) {
  return fetchSupabaseJson<UserList>(config, '/rest/v1/rpc/list_users', {
    method: 'POST',
    token: params.token,
    body: {
      p_filter: params.filter,
      p_search: params.search,
      p_limit: params.limit,
      p_offset: params.offset,
    },
  });
}
