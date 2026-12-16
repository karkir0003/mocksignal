create or replace function get_evaluation_by_token(p_token uuid)
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id,
    'candidate_name', c.full_name,
    'interview_type_id', e.interview_type_id,
    'interview_type_name', e.interview_type_name,
    'question_title', e.question_title,
    'hireability', e.hireability,
    'overall_feedback', e.overall_feedback,
    'interviewed_at', e.interviewed_at,
    'scores', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'criterion_key', s.criterion_key,
          'criterion_label', s.criterion_label,
          'score', s.score,
          'justification', s.justification
        ) order by s.display_order
      ) from evaluation_scores s where s.evaluation_id = e.id
    ), '[]'::jsonb)
  )
  from evaluations e
  join candidates c on c.id = e.candidate_id
  where e.public_token = p_token;
$$;