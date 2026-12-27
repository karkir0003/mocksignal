-- Data quality invariants for MockSignal.
-- Run with: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/data_quality.sql

DO $$
DECLARE
  v_dup_count int;
  v_mismatch_count int;
BEGIN
  -- Invariant: at most one active rubric criterion per (interview_type_id, criterion_key)
  SELECT COUNT(*) INTO v_dup_count
  FROM (
    SELECT interview_type_id, criterion_key
    FROM public.rubric_criteria
    WHERE is_active = true
    GROUP BY interview_type_id, criterion_key
    HAVING COUNT(*) > 1
  ) dupes;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION
      'DATA QUALITY FAILED: % duplicate active (interview_type_id, criterion_key) pair(s) in public.rubric_criteria',
      v_dup_count;
  END IF;

  -- Invariant: at most one active question per (interview_type_id, lower(title))
  SELECT COUNT(*) INTO v_dup_count
  FROM (
    SELECT interview_type_id, lower(title)
    FROM public.questions
    WHERE is_active = true
    GROUP BY interview_type_id, lower(title)
    HAVING COUNT(*) > 1
  ) dupes;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION
      'DATA QUALITY FAILED: % duplicate active (interview_type_id, title) pair(s) in public.questions',
      v_dup_count;
  END IF;

  -- Invariant: a user is an interviewer exactly when their interviewer record is approved
  SELECT COUNT(*) INTO v_mismatch_count
  FROM public.profiles p
  LEFT JOIN public.interviewers i ON i.user_id = p.id
  WHERE (p.role = 'interviewer' AND i.status IS DISTINCT FROM 'approved')
     OR (p.role = 'candidate' AND i.status = 'approved');

  IF v_mismatch_count > 0 THEN
    RAISE EXCEPTION
      'DATA QUALITY FAILED: % user(s) whose role does not match their record in public.interviewers',
      v_mismatch_count;
  END IF;
END $$;
