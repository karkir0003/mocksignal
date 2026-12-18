import type { HistoryEvaluation } from '../../../src/lib/candidateStats';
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
    'candidates.email': `ilike.${params.email}`,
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
}

/**
 * Fetches evaluations across candidates for staff dashboards.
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
 * Currently used by the Grade Interview and Question Bank tabs (admin/interviewer only).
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
}

/**
 * Fetches active questions ordered alphabetically by title.
 * Used by the Grade Interview and Question Bank tabs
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