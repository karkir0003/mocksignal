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