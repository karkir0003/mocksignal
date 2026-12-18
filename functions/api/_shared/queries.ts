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