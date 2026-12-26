-- For authenticated user endpoints, we should enforce that users have a verified email for security

-- As per Supabase docs: https://supabase.com/docs/guides/auth/passwords
-- the production instance explicitly requires email to be verified and email_confirmed_at for verified emails is populated

-- This migration handles the read path for candidate's scores
CREATE OR REPLACE FUNCTION public.verified_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT lower(trim(email)) FROM auth.users
  WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.verified_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verified_email() TO authenticated;

ALTER POLICY "Candidate read own record" ON public.candidates
  USING (email = (SELECT public.verified_email()));

ALTER POLICY "Candidate read own evaluations" ON public.evaluations
  USING (candidate_id IN (
    SELECT c.id FROM public.candidates c WHERE c.email = (SELECT public.verified_email())
  ));

ALTER POLICY "Candidate read own scores" ON public.evaluation_scores
  USING (evaluation_id IN (
    SELECT e.id
    FROM public.evaluations e
    JOIN public.candidates c ON c.id = e.candidate_id
    WHERE c.email = (SELECT public.verified_email())
  ));

-- Lets the API select email_confirmed_at with the profile and reject unverified users in one request.
-- Only answers for the caller's own profile; NULL for anyone else's.
CREATE OR REPLACE FUNCTION public.email_confirmed_at(p public.profiles)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.email_confirmed_at FROM auth.users u
  WHERE u.id = p.id AND u.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.email_confirmed_at(public.profiles) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.email_confirmed_at(public.profiles) TO authenticated;

-- Admin and interviewer access also needs a verified email

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  ) AND public.verified_email() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_interviewer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'interviewer'
  ) AND public.verified_email() IS NOT NULL;
$$;

-- Same function as before; only the caller lookup changed, to require a verified email
CREATE OR REPLACE FUNCTION public.submit_evaluation(
  p_candidate_email       text,
  p_candidate_name        text,
  p_interview_type_id     uuid,
  p_question_id           uuid,
  p_question_title        text,
  p_save_question_to_bank boolean,
  p_hireability           text,
  p_overall_feedback      text,
  p_interviewed_at        date,
  p_scores                jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id             uuid;
  v_caller_role           text;
  v_caller_email          text;
  v_candidate_email       text;
  v_candidate_name        text;
  v_candidate_id          uuid;
  v_interview_type_name   text;
  v_question_id           uuid;
  v_question_title        text;
  v_question_created      boolean := false;
  v_question_is_active    boolean;
  v_custom_title          text;
  v_hireability           text;
  v_overall_feedback      text;
  v_interviewed_at        date;
  v_active_criteria_count int;
  v_submitted_count       int;
  v_distinct_count        int;
  v_matched_count         int;
  v_invalid_score_count   int;
  v_evaluation_id         uuid;
  v_public_token          uuid;
BEGIN
  -- 1. Authentication & Authorization (defense in depth)
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.role, lower(trim(p.email))
    INTO v_caller_role, v_caller_email
  FROM public.profiles p
  WHERE p.id = v_caller_id AND public.verified_email() IS NOT NULL;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'interviewer') THEN
    RAISE EXCEPTION 'Forbidden: only interviewers and admins can submit evaluations'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'admin' AND COALESCE(p_save_question_to_bank, false) THEN
    RAISE EXCEPTION 'Forbidden: only admins can save questions to the bank'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Normalize & validate scalar inputs
  v_candidate_email := lower(trim(COALESCE(p_candidate_email, '')));
  IF v_candidate_email = '' OR v_candidate_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Invalid candidate email'
      USING ERRCODE = '22023';
  END IF;

  -- Admins are exempt so they can run test evaluations on themselves
  IF v_caller_role <> 'admin' AND v_candidate_email = v_caller_email THEN
    RAISE EXCEPTION 'Forbidden: interviewers cannot grade themselves'
      USING ERRCODE = '42501';
  END IF;

  v_candidate_name := trim(COALESCE(p_candidate_name, ''));
  IF v_candidate_name = '' THEN
    RAISE EXCEPTION 'Candidate name is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_interview_type_id IS NULL THEN
    RAISE EXCEPTION 'Interview type is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT it.name
    INTO v_interview_type_name
  FROM public.interview_types it
  WHERE it.id = p_interview_type_id
    AND it.is_active = true;

  IF v_interview_type_name IS NULL THEN
    RAISE EXCEPTION 'Active interview type not found'
      USING ERRCODE = '22023';
  END IF;

  v_hireability := trim(COALESCE(p_hireability, ''));
  IF v_hireability NOT IN ('No Hire', 'Partial Hire', 'Hire', 'Strong Hire') THEN
    RAISE EXCEPTION 'Invalid hireability verdict'
      USING ERRCODE = '22023';
  END IF;

  v_overall_feedback := trim(COALESCE(p_overall_feedback, ''));
  IF v_overall_feedback = '' THEN
    RAISE EXCEPTION 'Overall feedback is required'
      USING ERRCODE = '22023';
  END IF;

  v_interviewed_at := COALESCE(p_interviewed_at, current_date);

  -- Validate question inputs before performing any writes
  IF p_question_id IS NOT NULL THEN
    SELECT q.id, q.title
      INTO v_question_id, v_question_title
    FROM public.questions q
    WHERE q.id = p_question_id
      AND q.interview_type_id = p_interview_type_id;

    IF v_question_id IS NULL THEN
      RAISE EXCEPTION 'Question not found for the selected interview type'
        USING ERRCODE = '22023';
    END IF;
    v_question_created := false;
  ELSE
    v_custom_title := trim(COALESCE(p_question_title, ''));
    IF v_custom_title = '' THEN
      RAISE EXCEPTION 'Question title is required when no question_id is provided'
        USING ERRCODE = '22023';
    END IF;

    SELECT q.id, q.title, q.is_active
      INTO v_question_id, v_question_title, v_question_is_active
    FROM public.questions q
    WHERE q.interview_type_id = p_interview_type_id
      AND lower(trim(q.title)) = lower(v_custom_title);

    IF v_question_id IS NULL THEN
      v_question_title := v_custom_title;
    ELSIF v_question_is_active THEN
      RAISE EXCEPTION 'Question already exists in the question bank'
        USING ERRCODE = 'PT409';
    END IF;
  END IF;

  -- 3. Strictly validate p_scores against active rubric_criteria for this track
  IF p_scores IS NULL OR jsonb_typeof(p_scores) <> 'array' OR jsonb_array_length(p_scores) = 0 THEN
    RAISE EXCEPTION 'Evaluation scores must be a non-empty array'
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)
    INTO v_invalid_score_count
  FROM jsonb_array_elements(p_scores) AS elem
  WHERE jsonb_typeof(elem) <> 'object'
     OR jsonb_typeof(elem -> 'criterion_key') <> 'string'
     OR trim(COALESCE(elem ->> 'criterion_key', '')) = ''
     OR jsonb_typeof(elem -> 'score') <> 'number'
     OR (elem ->> 'score') !~ '^[1-5]$'
     OR (elem ? 'justification' AND jsonb_typeof(elem -> 'justification') NOT IN ('string', 'null'));

  IF v_invalid_score_count > 0 THEN
    RAISE EXCEPTION 'Each score entry must include a valid criterion_key and an integer score between 1 and 5'
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)
    INTO v_active_criteria_count
  FROM public.rubric_criteria rc
  WHERE rc.interview_type_id = p_interview_type_id
    AND rc.is_active = true;

  IF v_active_criteria_count = 0 THEN
    RAISE EXCEPTION 'No active rubric criteria configured for the selected interview type'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    COUNT(*),
    COUNT(DISTINCT trim(elem ->> 'criterion_key'))
    INTO v_submitted_count, v_distinct_count
  FROM jsonb_array_elements(p_scores) AS elem;

  IF v_distinct_count <> v_submitted_count THEN
    RAISE EXCEPTION 'Duplicate criterion_key values are not allowed in evaluation scores'
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)
    INTO v_matched_count
  FROM jsonb_array_elements(p_scores) AS elem
  JOIN public.rubric_criteria rc
    ON rc.interview_type_id = p_interview_type_id
   AND rc.criterion_key = trim(elem ->> 'criterion_key')
   AND rc.is_active = true;

  IF v_submitted_count <> v_active_criteria_count OR v_matched_count <> v_active_criteria_count THEN
    RAISE EXCEPTION 'Evaluation scores must exactly match all active rubric criteria for the selected interview type'
      USING ERRCODE = '22023';
  END IF;

  -- 4. Atomic write 1: Upsert candidate (email is source of truth; only admins rename on conflict)
  INSERT INTO public.candidates (email, full_name)
  VALUES (v_candidate_email, v_candidate_name)
  ON CONFLICT (email) DO UPDATE
    SET full_name = CASE
      WHEN v_caller_role = 'admin' THEN EXCLUDED.full_name
      ELSE candidates.full_name
    END
  RETURNING id INTO v_candidate_id;

  -- 5. Atomic write 2: Insert an unmatched custom question, active only when saved to the bank
  IF v_question_id IS NULL THEN
    -- Must match idx_questions_track_title_ci, which also covers exact duplicates
    INSERT INTO public.questions (interview_type_id, title, is_active, created_by)
    VALUES (
      p_interview_type_id,
      v_question_title,
      COALESCE(p_save_question_to_bank, false),
      v_caller_id
    )
    ON CONFLICT (interview_type_id, lower(trim(title))) DO NOTHING
    RETURNING id INTO v_question_id;

    IF v_question_id IS NOT NULL THEN
      -- True only for bank questions: the grading form adds these to its dropdown
      v_question_created := COALESCE(p_save_question_to_bank, false);
    ELSE
      -- Another submission added the same title after the check above: apply the same rules
      SELECT q.id, q.title, q.is_active
        INTO v_question_id, v_question_title, v_question_is_active
      FROM public.questions q
      WHERE q.interview_type_id = p_interview_type_id
        AND lower(trim(q.title)) = lower(v_custom_title);

      IF v_question_is_active THEN
        RAISE EXCEPTION 'Question already exists in the question bank'
          USING ERRCODE = 'PT409';
      END IF;
    END IF;
  END IF;

  -- 6. Atomic write 3: Insert evaluation attributed to caller
  INSERT INTO public.evaluations (
    candidate_id,
    interviewer_id,
    interview_type_id,
    question_id,
    interview_type_name,
    question_title,
    hireability,
    overall_feedback,
    interviewed_at
  ) VALUES (
    v_candidate_id,
    v_caller_id,
    p_interview_type_id,
    v_question_id,
    v_interview_type_name,
    v_question_title,
    v_hireability,
    v_overall_feedback,
    v_interviewed_at
  )
  RETURNING id, public_token
    INTO v_evaluation_id, v_public_token;

  -- 7. Atomic write 4: Bulk insert evaluation_scores using DB-authoritative labels & display_order
  INSERT INTO public.evaluation_scores (
    evaluation_id,
    criterion_key,
    criterion_label,
    score,
    justification,
    display_order
  )
  SELECT
    v_evaluation_id,
    rc.criterion_key,
    rc.label,
    (elem ->> 'score')::smallint,
    trim(COALESCE(elem ->> 'justification', '')),
    rc.display_order
  FROM jsonb_array_elements(p_scores) AS elem
  JOIN public.rubric_criteria rc
    ON rc.interview_type_id = p_interview_type_id
   AND rc.criterion_key = trim(elem ->> 'criterion_key')
   AND rc.is_active = true;

  RETURN jsonb_build_object(
    'evaluation_id', v_evaluation_id,
    'public_token', v_public_token,
    'candidate_id', v_candidate_id,
    'question_id', v_question_id,
    'question_created', v_question_created
  );
END;
$$;
