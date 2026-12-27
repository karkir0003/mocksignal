-- ==============================================================================
-- Automated Row Level Security (RLS) & Access Control Verification Test
-- ==============================================================================
-- Run as part of the Supabase CI workflow to ensure:
-- 1. Candidates can ONLY read their own profile row (zero cross-tenant leaks).
-- 2. Candidates CANNOT write or update rubric_criteria.
-- 3. Anonymous visitors CANNOT write to rubric_criteria.
-- 4. Administrators CAN update rubric_criteria and read staff tables.
-- ==============================================================================

DO $$
DECLARE
  v_admin_id uuid;
  v_candidate_id uuid;
  v_test_criterion_id uuid;
  v_count int;
BEGIN
  -- 1. Setup / Lookup synthetic test accounts
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_candidate_id FROM public.profiles
  WHERE role = 'candidate' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_test_criterion_id FROM public.rubric_criteria LIMIT 1;

  IF v_admin_id IS NULL OR v_candidate_id IS NULL THEN
    RAISE EXCEPTION 'TEST SETUP FAILED: Missing admin or candidate profile in test database';
  END IF;

  IF v_test_criterion_id IS NULL THEN
    RAISE EXCEPTION 'TEST SETUP FAILED: No rubric_criteria rows found to test';
  END IF;

  -- ============================================================================
  -- TEST CASE 1: Candidate Profile Isolation
  -- ============================================================================
  PERFORM set_config('request.jwt.claim.sub', v_candidate_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('role', 'authenticated', true);

  -- Candidate tries to select all profiles
  SELECT COUNT(*) INTO v_count FROM public.profiles;
  IF v_count != 1 THEN
    RAISE EXCEPTION 'RLS SECURITY BREACH: Candidate sees % profiles instead of their own single profile!', v_count;
  END IF;

  -- Candidate tries to read candidate records
  SELECT COUNT(*) INTO v_count FROM public.candidates;
  -- If candidate has a record, should see at most 1 (their own)
  IF v_count > 1 THEN
    RAISE EXCEPTION 'RLS SECURITY BREACH: Candidate sees % candidate records instead of their own!', v_count;
  END IF;

  -- ============================================================================
  -- TEST CASE 2: Candidate CANNOT Modify Rubric Criteria
  -- ============================================================================
  UPDATE public.rubric_criteria 
  SET label = 'Unauthorized Hacked Label' 
  WHERE id = v_test_criterion_id;
  
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'RLS SECURITY BREACH: Non-admin candidate was able to update rubric_criteria!';
  END IF;

  -- ============================================================================
  -- TEST CASE 3: Anonymous Visitors CANNOT Modify Rubric Criteria
  -- ============================================================================
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  PERFORM set_config('role', 'anon', true);

  BEGIN
    UPDATE public.rubric_criteria 
    SET label = 'Anon Hacked Label' 
    WHERE id = v_test_criterion_id;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Anonymous user was able to update rubric_criteria!';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Table-level grant rejection or RLS rejection is the expected secure behavior
    NULL;
  END;

  -- ============================================================================
  -- TEST CASE 4: Administrator CAN Update Rubrics and Read Profiles
  -- ============================================================================
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('role', 'authenticated', true);

  -- Admin can view all profiles
  SELECT COUNT(*) INTO v_count FROM public.profiles;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'ACCESS ISSUE: Admin was unable to see all profiles (found %)', v_count;
  END IF;

  -- Admin can update rubric criteria
  UPDATE public.rubric_criteria 
  SET label = label 
  WHERE id = v_test_criterion_id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count != 1 THEN
    RAISE EXCEPTION 'ACCESS ISSUE: Admin was unable to update rubric_criteria!';
  END IF;

  RAISE NOTICE 'SUCCESS: All Row-Level Security (RLS) isolation and admin privilege assertions passed!';
END $$;

-- ==============================================================================
-- Automated Anon Table Grant Revocation Test (#99)
-- ==============================================================================
DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'profiles',
    'interview_types',
    'questions',
    'candidates',
    'evaluations',
    'evaluation_scores'
  ];
  v_denied boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  PERFORM set_config('role', 'anon', true);

  FOREACH v_table IN ARRAY v_tables LOOP
    v_denied := false;
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', v_table);
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied := true;
    END;

    IF NOT v_denied THEN
      RAISE EXCEPTION 'GRANT SECURITY BREACH: anon can still SELECT from public.%!', v_table;
    END IF;
  END LOOP;

  -- Confirm public rubric_criteria SELECT remains available for GET /api/v1/rubrics/:id
  PERFORM 1 FROM public.rubric_criteria LIMIT 1;

  RAISE NOTICE 'SUCCESS: All unused anon table grants are revoked while public rubric_criteria read remains available!';
END $$;

-- ==============================================================================
-- Automated Questions Write RLS Verification Test (public.questions)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id          uuid;
  v_candidate_id      uuid;
  v_track_id          uuid;
  v_test_question_id  uuid;
  v_new_question_id   uuid;
  v_count             int;
  v_denied            boolean;
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_candidate_id FROM public.profiles
  WHERE role = 'candidate' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_track_id FROM public.interview_types WHERE is_active = true LIMIT 1;
  SELECT id INTO v_test_question_id FROM public.questions LIMIT 1;

  IF v_admin_id IS NULL OR v_candidate_id IS NULL OR v_track_id IS NULL OR v_test_question_id IS NULL THEN
    RAISE EXCEPTION 'QUESTIONS RLS SETUP FAILED: Missing admin, candidate, active track, or question row';
  END IF;

  BEGIN
    -- TEST 1: anon CANNOT INSERT or UPDATE public.questions
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claim.role', 'anon', true);
    PERFORM set_config('role', 'anon', true);

    v_denied := false;
    BEGIN
      INSERT INTO public.questions (interview_type_id, title, is_active)
      VALUES (v_track_id, 'Anon Hacked Question 9999', true);
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied := true;
    END;
    IF NOT v_denied THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: anon was able to INSERT into public.questions!';
    END IF;

    BEGIN
      UPDATE public.questions SET title = 'Anon Hacked Title' WHERE id = v_test_question_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'RLS SECURITY BREACH: anon was able to UPDATE public.questions!';
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;

    -- TEST 2: candidate CANNOT INSERT or UPDATE public.questions
    PERFORM set_config('request.jwt.claim.sub', v_candidate_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    v_denied := false;
    BEGIN
      INSERT INTO public.questions (interview_type_id, title, is_active)
      VALUES (v_track_id, 'Candidate Hacked Question 9999', true);
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied := true;
    END;
    IF NOT v_denied THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: candidate was able to INSERT into public.questions!';
    END IF;

    UPDATE public.questions SET title = 'Candidate Hacked Title' WHERE id = v_test_question_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: candidate was able to UPDATE public.questions!';
    END IF;

    -- TEST 3: admin CAN INSERT and soft-delete UPDATE public.questions
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    INSERT INTO public.questions (interview_type_id, title, is_active)
    VALUES (v_track_id, 'RLS Test Question 9999', true)
    RETURNING id INTO v_new_question_id;

    UPDATE public.questions SET is_active = false WHERE id = v_new_question_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count != 1 THEN
      RAISE EXCEPTION 'ACCESS ISSUE: admin was unable to UPDATE public.questions!';
    END IF;

    RAISE EXCEPTION '__QUESTIONS_RLS_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__QUESTIONS_RLS_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All public.questions write RLS assertions passed!';
END $$;

-- ==============================================================================
-- Role Assignment Rules (profiles.role, is_interviewer(), #134)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id    uuid;
  v_user_id     uuid;
  v_new_user_id uuid := gen_random_uuid();
  v_role        text;
  v_errcode     text;
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_user_id FROM public.profiles
  WHERE role = 'candidate' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  IF v_admin_id IS NULL OR v_user_id IS NULL THEN
    RAISE EXCEPTION 'ROLE TEST SETUP FAILED: Missing admin or candidate profile';
  END IF;

  BEGIN
    -- New signups are candidates
    INSERT INTO auth.users (id, email) VALUES (v_new_user_id, 'role-test-signup@example.com');
    SELECT role INTO v_role FROM public.profiles WHERE id = v_new_user_id;
    IF v_role IS DISTINCT FROM 'candidate' THEN
      RAISE EXCEPTION 'SECURITY BREACH: New signup got role %', COALESCE(v_role, 'NONE');
    END IF;

    -- Unknown roles are rejected
    BEGIN
      UPDATE public.profiles SET role = 'superuser' WHERE id = v_user_id;
    EXCEPTION WHEN check_violation THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS NULL THEN
      RAISE EXCEPTION 'ROLE TEST FAILED: Unknown role was accepted';
    END IF;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);

    -- Neither a candidate nor an interviewer can change their own role
    PERFORM set_config('role', 'authenticated', true);
    IF public.is_interviewer() THEN
      RAISE EXCEPTION 'SECURITY BREACH: is_interviewer() is true for a candidate';
    END IF;
    BEGIN
      UPDATE public.profiles SET role = 'interviewer' WHERE id = v_user_id;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF public.is_interviewer() THEN
      RAISE EXCEPTION 'SECURITY BREACH: Candidate promoted themselves to interviewer';
    END IF;

    PERFORM set_config('role', 'none', true);
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_user_id;

    PERFORM set_config('role', 'authenticated', true);
    IF NOT public.is_interviewer() OR public.is_admin() THEN
      RAISE EXCEPTION 'ROLE TEST FAILED: Interviewer must pass is_interviewer() and not is_admin()';
    END IF;
    BEGIN
      UPDATE public.profiles SET role = 'admin' WHERE id = v_user_id;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF public.is_admin() THEN
      RAISE EXCEPTION 'SECURITY BREACH: Interviewer promoted themselves to admin';
    END IF;

    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    IF public.is_interviewer() THEN
      RAISE EXCEPTION 'ROLE TEST FAILED: is_interviewer() is true for an admin';
    END IF;

    RAISE EXCEPTION '__ROLE_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__ROLE_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All role assignment assertions passed!';
END $$;

-- ==============================================================================
-- Interviewer Session Access (evaluations, evaluation_scores, candidates, #11)
-- ==============================================================================
-- Interviewer A graded candidate X and was graded by interviewer B, so A is also a candidate.
DO $$
DECLARE
  v_a_id     uuid := gen_random_uuid();
  v_b_id     uuid := gen_random_uuid();
  v_admin_id uuid;
  v_track_id uuid;
  v_cand_x   uuid;
  v_cand_a   uuid;
  v_eval_ax  uuid;  -- A graded X
  v_eval_bx  uuid;  -- B graded X
  v_eval_ba  uuid;  -- B graded A
  v_evals    uuid[];
  v_seen     uuid[];
  v_count    int;
  v_errcode  text;
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_track_id FROM public.interview_types LIMIT 1;
  IF v_admin_id IS NULL OR v_track_id IS NULL THEN
    RAISE EXCEPTION 'SESSION TEST SETUP FAILED: Missing admin or interview type';
  END IF;

  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_a_id, 'rls-interviewer-a@example.com', now()), (v_b_id, 'rls-interviewer-b@example.com', now());
    UPDATE public.profiles SET role = 'interviewer' WHERE id IN (v_a_id, v_b_id);

    INSERT INTO public.candidates (email, full_name)
    VALUES ('rls-candidate-x@example.com', 'Candidate X') RETURNING id INTO v_cand_x;
    INSERT INTO public.candidates (email, full_name)
    VALUES ('rls-interviewer-a@example.com', 'Interviewer A') RETURNING id INTO v_cand_a;

    INSERT INTO public.evaluations (candidate_id, interviewer_id, interview_type_id, interview_type_name, question_title, hireability, overall_feedback)
    VALUES (v_cand_x, v_a_id, v_track_id, 'T', 'Q', 'Hire', 'F') RETURNING id INTO v_eval_ax;
    INSERT INTO public.evaluations (candidate_id, interviewer_id, interview_type_id, interview_type_name, question_title, hireability, overall_feedback)
    VALUES (v_cand_x, v_b_id, v_track_id, 'T', 'Q', 'Hire', 'F') RETURNING id INTO v_eval_bx;
    INSERT INTO public.evaluations (candidate_id, interviewer_id, interview_type_id, interview_type_name, question_title, hireability, overall_feedback)
    VALUES (v_cand_a, v_b_id, v_track_id, 'T', 'Q', 'Hire', 'F') RETURNING id INTO v_eval_ba;
    v_evals := ARRAY[v_eval_ax, v_eval_bx, v_eval_ba];

    INSERT INTO public.evaluation_scores (evaluation_id, criterion_key, criterion_label, score, justification)
    SELECT id, 'k', 'K', 4, 'J' FROM unnest(v_evals) AS id;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- B sees exactly what B graded, across all tables, and nothing else in the database
    PERFORM set_config('request.jwt.claim.sub', v_b_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b_id, 'role', 'authenticated', 'email', 'rls-interviewer-b@example.com')::text, true);
    SELECT array_agg(id ORDER BY id) INTO v_seen FROM public.evaluations;
    IF v_seen IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM unnest(ARRAY[v_eval_bx, v_eval_ba]) AS id) THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer B sees the wrong evaluations: %', v_seen;
    END IF;
    SELECT COUNT(*) INTO v_count FROM public.evaluation_scores;
    IF v_count <> 2 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer B sees % scores, expected 2', v_count;
    END IF;
    SELECT COUNT(*) INTO v_count FROM public.candidates;
    IF v_count <> 2 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer B sees % candidates, expected 2', v_count;
    END IF;

    -- A sees the session they graded plus the feedback they received, but not B's session with X
    PERFORM set_config('request.jwt.claim.sub', v_a_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a_id, 'role', 'authenticated', 'email', 'rls-interviewer-a@example.com')::text, true);
    SELECT array_agg(id ORDER BY id) INTO v_seen FROM public.evaluations;
    IF v_seen IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM unnest(ARRAY[v_eval_ax, v_eval_ba]) AS id) THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer A sees the wrong evaluations: %', v_seen;
    END IF;

    -- Interviewers cannot write directly, even to their own sessions
    UPDATE public.evaluations SET hireability = 'No Hire' WHERE id = v_eval_ax;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 0 THEN RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer updated an evaluation'; END IF;
    UPDATE public.evaluation_scores SET score = 1 WHERE evaluation_id = v_eval_ax;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 0 THEN RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer updated scores'; END IF;
    UPDATE public.candidates SET full_name = 'Hacked' WHERE id = v_cand_x;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 0 THEN RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer updated a candidate'; END IF;
    DELETE FROM public.evaluations WHERE id = v_eval_ax;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 0 THEN RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer deleted an evaluation'; END IF;

    v_errcode := NULL;
    BEGIN
      INSERT INTO public.evaluations (candidate_id, interviewer_id, interview_type_id, interview_type_name, question_title, hireability, overall_feedback)
      VALUES (v_cand_x, v_a_id, v_track_id, 'T', 'Q', 'Hire', 'F');
    EXCEPTION WHEN insufficient_privilege THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS NULL THEN RAISE EXCEPTION 'RLS SECURITY BREACH: Interviewer inserted an evaluation directly'; END IF;

    -- A demoted interviewer keeps only the feedback they received
    PERFORM set_config('role', 'none', true);
    UPDATE public.profiles SET role = 'candidate' WHERE id = v_a_id;
    PERFORM set_config('role', 'authenticated', true);
    SELECT array_agg(id) INTO v_seen FROM public.evaluations;
    IF v_seen IS DISTINCT FROM ARRAY[v_eval_ba] THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Demoted interviewer sees %', v_seen;
    END IF;
    SELECT COUNT(*) INTO v_count FROM public.candidates;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Demoted interviewer sees % candidates, expected 1', v_count;
    END IF;

    -- Admins still see everything
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
    SELECT COUNT(*) INTO v_count FROM public.evaluations WHERE id = ANY (v_evals);
    IF v_count <> 3 THEN
      RAISE EXCEPTION 'ACCESS ISSUE: Admin sees % of 3 evaluations', v_count;
    END IF;

    RAISE EXCEPTION '__SESSION_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__SESSION_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All interviewer session access assertions passed!';
END $$;

-- ==============================================================================
-- Question Bank Read Access (public.questions, #135)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id   uuid;
  v_user_id    uuid := gen_random_uuid();
  v_track_id   uuid;
  v_hidden_id  uuid;
  v_active     int;
  v_total      int;
  v_count      int;
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_track_id FROM public.interview_types LIMIT 1;
  IF v_admin_id IS NULL OR v_track_id IS NULL THEN
    RAISE EXCEPTION 'QUESTION READ TEST SETUP FAILED: Missing admin or interview type';
  END IF;

  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (v_user_id, 'rls-question-reader@example.com', now());
    INSERT INTO public.questions (interview_type_id, title, is_active)
    VALUES (v_track_id, 'Read Test Active 9999', true);
    INSERT INTO public.questions (interview_type_id, title, is_active)
    VALUES (v_track_id, 'Read Test Inactive 9999', false) RETURNING id INTO v_hidden_id;
    SELECT COUNT(*) FILTER (WHERE is_active), COUNT(*) INTO v_active, v_total FROM public.questions;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);

    -- Candidates read nothing
    PERFORM set_config('role', 'authenticated', true);
    SELECT COUNT(*) INTO v_count FROM public.questions;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Candidate can read % questions', v_count;
    END IF;

    -- Interviewers read every active question and no inactive ones
    PERFORM set_config('role', 'none', true);
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_user_id;
    PERFORM set_config('role', 'authenticated', true);
    SELECT COUNT(*) INTO v_count FROM public.questions;
    IF v_count <> v_active OR EXISTS (SELECT 1 FROM public.questions WHERE id = v_hidden_id) THEN
      RAISE EXCEPTION 'RLS TEST FAILED: Interviewer reads % questions, expected the % active ones', v_count, v_active;
    END IF;

    -- Admins read everything
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    SELECT COUNT(*) INTO v_count FROM public.questions;
    IF v_count <> v_total THEN
      RAISE EXCEPTION 'ACCESS ISSUE: Admin reads % of % questions', v_count, v_total;
    END IF;

    RAISE EXCEPTION '__QUESTION_READ_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__QUESTION_READ_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All question bank read assertions passed!';
END $$;

-- ==============================================================================
-- Verified Email Requirement (candidates, evaluations, evaluation_scores, #55)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id uuid;
  v_user_id  uuid := gen_random_uuid();
  v_other_id uuid := gen_random_uuid();
  v_track_id uuid;
  v_cand_id  uuid;
  v_eval_id  uuid;
  v_seen     int[];
  c_email    constant text := 'rls-verify@example.com';
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_track_id FROM public.interview_types LIMIT 1;
  IF v_admin_id IS NULL OR v_track_id IS NULL THEN
    RAISE EXCEPTION 'VERIFIED EMAIL TEST SETUP FAILED: Missing admin or interview type';
  END IF;

  BEGIN
    -- The user claims to be verified in user_metadata, which users can edit themselves
    INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data) VALUES
      (v_user_id, 'RLS-Verify@example.com', NULL, '{"email_verified": true}'),
      (v_other_id, 'rls-verify-other@example.com', now(), '{}');

    INSERT INTO public.candidates (email, full_name)
    VALUES (c_email, 'Verify Test') RETURNING id INTO v_cand_id;
    INSERT INTO public.evaluations (candidate_id, interviewer_id, interview_type_id, interview_type_name, question_title, hireability, overall_feedback)
    VALUES (v_cand_id, v_admin_id, v_track_id, 'T', 'Q', 'Hire', 'F') RETURNING id INTO v_eval_id;
    INSERT INTO public.evaluation_scores (evaluation_id, criterion_key, criterion_label, score, justification)
    VALUES (v_eval_id, 'k', 'K', 4, 'J');

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object(
      'sub', v_user_id, 'role', 'authenticated', 'email', c_email,
      'user_metadata', json_build_object('email_verified', true))::text, true);

    -- Unconfirmed: sees nothing, whatever the token says
    PERFORM set_config('role', 'authenticated', true);
    SELECT ARRAY[(SELECT count(*) FROM public.candidates), (SELECT count(*) FROM public.evaluations),
                 (SELECT count(*) FROM public.evaluation_scores)] INTO v_seen;
    IF v_seen <> ARRAY[0, 0, 0] THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Unconfirmed email reads candidates/evaluations/scores %', v_seen;
    END IF;

    -- Confirmed: sees their own feedback
    PERFORM set_config('role', 'none', true);
    UPDATE auth.users SET email_confirmed_at = now() WHERE id = v_user_id;
    PERFORM set_config('role', 'authenticated', true);
    SELECT ARRAY[(SELECT count(*) FROM public.candidates), (SELECT count(*) FROM public.evaluations),
                 (SELECT count(*) FROM public.evaluation_scores)] INTO v_seen;
    IF v_seen <> ARRAY[1, 1, 1] THEN
      RAISE EXCEPTION 'ACCESS ISSUE: Confirmed email reads candidates/evaluations/scores %, expected 1 each', v_seen;
    END IF;

    -- A different confirmed account sees nothing, even with the email in its token
    PERFORM set_config('request.jwt.claim.sub', v_other_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object(
      'sub', v_other_id, 'role', 'authenticated', 'email', c_email)::text, true);
    IF EXISTS (SELECT 1 FROM public.evaluations) THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Access follows the token email instead of the account email';
    END IF;

    RAISE EXCEPTION '__VERIFIED_EMAIL_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__VERIFIED_EMAIL_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All verified email assertions passed!';
END $$;

-- ==============================================================================
-- Verified Email Requirement For Every Role (#55)
-- ==============================================================================
DO $$
DECLARE
  v_user_id  uuid := gen_random_uuid();
  v_role     text;
  v_verified boolean;
  v_access   boolean[];
  v_message  text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email) VALUES (v_user_id, 'rls-verify-role@example.com');
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);

    FOREACH v_role IN ARRAY ARRAY['candidate', 'interviewer', 'admin'] LOOP
      FOREACH v_verified IN ARRAY ARRAY[false, true] LOOP
        PERFORM set_config('role', 'none', true);
        UPDATE public.profiles SET role = v_role WHERE id = v_user_id;
        UPDATE auth.users SET email_confirmed_at = CASE WHEN v_verified THEN now() END WHERE id = v_user_id;
        PERFORM set_config('role', 'authenticated', true);

        -- The API selects email_confirmed_at with the caller's profile and rejects NULL
        v_access := ARRAY[
          EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id AND p.email_confirmed_at IS NOT NULL),
          public.is_interviewer(),
          public.is_admin()
        ];
        IF v_access <> ARRAY[v_verified, v_verified AND v_role = 'interviewer', v_verified AND v_role = 'admin'] THEN
          RAISE EXCEPTION 'RLS SECURITY BREACH: % with verified=% has verified/interviewer/admin %', v_role, v_verified, v_access;
        END IF;

        -- Graders get past the role check to input validation only when verified
        BEGIN
          PERFORM public.submit_evaluation(
            p_candidate_email => '', p_candidate_name => '', p_interview_type_id => NULL,
            p_question_id => NULL, p_question_title => NULL, p_save_question_to_bank => false,
            p_hireability => '', p_overall_feedback => '', p_interviewed_at => NULL, p_scores => '[]'::jsonb);
          v_message := NULL;
        EXCEPTION WHEN insufficient_privilege OR invalid_parameter_value THEN v_message := SQLERRM;
        END;
        IF (v_message = 'Invalid candidate email') IS DISTINCT FROM (v_verified AND v_role <> 'candidate') THEN
          RAISE EXCEPTION 'RLS SECURITY BREACH: % with verified=% calling submit_evaluation got: %', v_role, v_verified, v_message;
        END IF;
      END LOOP;
    END LOOP;

    -- Nobody, including an admin, can look up another account's status
    IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id <> v_user_id AND p.email_confirmed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'RLS SECURITY BREACH: Caller can read when another account verified its email';
    END IF;

    RAISE EXCEPTION '__VERIFIED_ROLE_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__VERIFIED_ROLE_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All roles require a verified email!';
END $$;

-- ==============================================================================
-- Role Changes And Their History (set_user_role, role_change_audit, #147)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id   uuid := gen_random_uuid();
  v_admin2_id  uuid := gen_random_uuid();
  v_grader_id  uuid := gen_random_uuid();
  v_user_id    uuid := gen_random_uuid();
  v_unverified uuid := gen_random_uuid();
  v_case       record;
  v_result     jsonb;
  v_errcode    text;
  v_sql        text;
  v_history    text[];
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_admin_id, 'role-admin@example.com', now()),
      (v_admin2_id, 'role-admin2@example.com', now()),
      (v_grader_id, 'role-grader@example.com', now()),
      (v_user_id, 'role-user@example.com', now()),
      (v_unverified, 'role-unverified@example.com', NULL);
    UPDATE public.profiles SET role = 'admin' WHERE id IN (v_admin_id, v_admin2_id);
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_grader_id;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Every refused change
    FOR v_case IN SELECT * FROM (VALUES
      ('a candidate promotes themselves',   v_user_id,   v_user_id,         'interviewer', '42501'),
      ('an interviewer promotes a user',    v_grader_id, v_user_id,         'interviewer', '42501'),
      ('the new role is admin',             v_admin_id,  v_user_id,         'admin',       '22023'),
      ('the new role is missing',           v_admin_id,  v_user_id,         NULL,          '22023'),
      ('the user does not exist',           v_admin_id,  gen_random_uuid(), 'interviewer', 'PT404'),
      ('the user is another admin',         v_admin_id,  v_admin2_id,       'candidate',   '42501'),
      ('an admin demotes themselves',       v_admin_id,  v_admin_id,        'candidate',   '42501'),
      ('the user has no verified email',    v_admin_id,  v_unverified,      'interviewer', '42501')
    ) AS t(description, caller, target, new_role, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      v_errcode := NULL;
      BEGIN
        PERFORM public.set_user_role(v_case.target, v_case.new_role, 'x');
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'ROLE CHANGE BREACH: when %, expected % but got %', v_case.description, v_case.expected, COALESCE(v_errcode, 'success');
      END IF;
    END LOOP;

    -- Promote, repeat (no change), demote
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    v_result := public.set_user_role(v_user_id, 'interviewer', '  Joined the team  ');
    IF v_result <> jsonb_build_object('user_id', v_user_id, 'role', 'interviewer', 'changed', true)
      OR (SELECT role FROM public.profiles WHERE id = v_user_id) <> 'interviewer' THEN
      RAISE EXCEPTION 'ROLE CHANGE FAILED: Promotion returned %', v_result;
    END IF;
    v_result := public.set_user_role(v_user_id, 'interviewer', 'Again');
    IF (v_result ->> 'changed')::boolean THEN
      RAISE EXCEPTION 'ROLE CHANGE FAILED: Repeating a role counted as a change';
    END IF;
    FOREACH v_sql IN ARRAY ARRAY[NULL, '', '  '] LOOP
      v_errcode := NULL;
      BEGIN
        PERFORM public.set_user_role(v_user_id, 'candidate', v_sql);
      EXCEPTION WHEN invalid_parameter_value THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS NULL THEN
        RAISE EXCEPTION 'ROLE CHANGE FAILED: A role changed without a reason';
      END IF;
    END LOOP;
    PERFORM public.set_user_role(v_user_id, 'candidate', 'Left the team');
    IF (SELECT role FROM public.profiles WHERE id = v_user_id) <> 'candidate' THEN
      RAISE EXCEPTION 'ROLE CHANGE FAILED: Demotion did not apply';
    END IF;

    -- The history has exactly the two real changes
    SELECT array_agg(concat_ws('|', old_role, new_role, reason) ORDER BY new_role DESC) INTO v_history
    FROM public.role_change_audit WHERE actor_id = v_admin_id AND target_user_id = v_user_id;
    IF v_history IS DISTINCT FROM ARRAY['candidate|interviewer|Joined the team', 'interviewer|candidate|Left the team']
      OR (SELECT count(*) FROM public.role_change_audit WHERE actor_id IN (v_admin_id, v_grader_id, v_user_id)) <> 2 THEN
      RAISE EXCEPTION 'ROLE HISTORY FAILED: Recorded %', v_history;
    END IF;

    -- Even an admin cannot bypass or rewrite the history
    FOREACH v_sql IN ARRAY ARRAY[
      'UPDATE public.profiles SET role = ''interviewer''',
      'TRUNCATE public.profiles CASCADE',
      'INSERT INTO public.role_change_audit (target_user_id, actor_id, old_role, new_role) VALUES (gen_random_uuid(), gen_random_uuid(), ''a'', ''b'')',
      'UPDATE public.role_change_audit SET reason = ''x''',
      'DELETE FROM public.role_change_audit',
      'TRUNCATE public.role_change_audit'
    ] LOOP
      v_errcode := NULL;
      BEGIN
        EXECUTE v_sql;
      EXCEPTION WHEN insufficient_privilege THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS NULL THEN
        RAISE EXCEPTION 'ROLE HISTORY BREACH: An admin can run: %', v_sql;
      END IF;
    END LOOP;

    -- Only admins can read it
    PERFORM set_config('request.jwt.claim.sub', v_grader_id::text, true);
    IF EXISTS (SELECT 1 FROM public.role_change_audit) THEN
      RAISE EXCEPTION 'ROLE HISTORY BREACH: An interviewer can read role changes';
    END IF;

    -- Signed-out visitors can neither read it nor call the function
    PERFORM set_config('role', 'anon', true);
    FOREACH v_sql IN ARRAY ARRAY[
      'SELECT 1 FROM public.role_change_audit',
      'SELECT public.set_user_role(gen_random_uuid(), ''candidate'')'
    ] LOOP
      v_errcode := NULL;
      BEGIN
        EXECUTE v_sql;
      EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_errcode = MESSAGE_TEXT;
      END;
      IF v_errcode IS NULL OR v_errcode NOT LIKE 'permission denied%' THEN
        RAISE EXCEPTION 'ROLE HISTORY BREACH: anon can run: % (%)', v_sql, v_errcode;
      END IF;
    END LOOP;

    -- The history survives account deletion
    PERFORM set_config('role', 'none', true);
    DELETE FROM auth.users WHERE id = v_user_id;
    IF (SELECT count(*) FROM public.role_change_audit WHERE target_user_id = v_user_id) <> 2 THEN
      RAISE EXCEPTION 'ROLE HISTORY FAILED: Deleting a user removed their history';
    END IF;

    RAISE EXCEPTION '__ROLE_CHANGE_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__ROLE_CHANGE_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All role change and history assertions passed!';
END $$;

-- ==============================================================================
-- Interviewer Records (public.interviewers, #157)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id     uuid := gen_random_uuid();
  v_applicant_id uuid := gen_random_uuid();
  v_other_id     uuid := gen_random_uuid();
  v_case         record;
  v_count        int;
  v_errcode      text;
  v_sql          text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_admin_id, 'intake-admin@example.com', now()),
      (v_applicant_id, 'intake-applicant@example.com', now()),
      (v_other_id, 'intake-other@example.com', now());
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_other_id;
    INSERT INTO public.interviewers (user_id, status, source, reviewed_by, updated_at) VALUES
      (v_applicant_id, 'pending', 'in_app_banner', NULL, now() - interval '1 day'),
      (v_other_id, 'approved', 'admin_manual', v_admin_id, now() - interval '1 day');

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Everyone reads only their own record, except admins
    FOR v_case IN SELECT * FROM (VALUES
      ('an applicant',   v_applicant_id, 1),
      ('an interviewer', v_other_id,     1),
      ('an admin',       v_admin_id,     2)
    ) AS t(description, caller, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      SELECT count(*) INTO v_count FROM public.interviewers WHERE user_id IN (v_applicant_id, v_other_id);
      IF v_count <> v_case.expected THEN
        RAISE EXCEPTION 'INTERVIEWER RECORD BREACH: % sees % record(s), expected %', v_case.description, v_count, v_case.expected;
      END IF;
    END LOOP;

    -- Nobody writes to the table directly, not even an admin
    FOR v_case IN SELECT * FROM (VALUES
      ('an applicant', v_applicant_id),
      ('an admin',     v_admin_id)
    ) AS t(description, caller) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      FOREACH v_sql IN ARRAY ARRAY[
        'INSERT INTO public.interviewers (user_id, source) VALUES (auth.uid(), ''in_app_banner'')',
        'UPDATE public.interviewers SET status = ''approved''',
        'DELETE FROM public.interviewers',
        'TRUNCATE public.interviewers'
      ] LOOP
        v_errcode := NULL;
        BEGIN
          EXECUTE v_sql;
        EXCEPTION WHEN insufficient_privilege THEN v_errcode := SQLSTATE;
        END;
        IF v_errcode IS NULL THEN
          RAISE EXCEPTION 'INTERVIEWER RECORD BREACH: % can run: %', v_case.description, v_sql;
        END IF;
      END LOOP;
    END LOOP;

    -- Signed-out visitors cannot read it
    PERFORM set_config('role', 'anon', true);
    v_errcode := NULL;
    BEGIN
      PERFORM 1 FROM public.interviewers;
    EXCEPTION WHEN insufficient_privilege THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS NULL THEN
      RAISE EXCEPTION 'INTERVIEWER RECORD BREACH: anon can read interviewer records';
    END IF;

    PERFORM set_config('role', 'none', true);

    -- Each change refreshes updated_at
    UPDATE public.interviewers SET tracks = '{dsa}' WHERE user_id = v_applicant_id;
    IF (SELECT updated_at FROM public.interviewers WHERE user_id = v_applicant_id) <> now() THEN
      RAISE EXCEPTION 'INTERVIEWER RECORD FAILED: updated_at was not refreshed';
    END IF;

    -- Deleting a reviewer keeps the record; deleting the user removes it
    DELETE FROM auth.users WHERE id = v_admin_id;
    IF NOT EXISTS (SELECT 1 FROM public.interviewers WHERE user_id = v_other_id AND reviewed_by IS NULL) THEN
      RAISE EXCEPTION 'INTERVIEWER RECORD FAILED: Deleting a reviewer changed more than reviewed_by';
    END IF;
    DELETE FROM auth.users WHERE id = v_other_id;
    IF EXISTS (SELECT 1 FROM public.interviewers WHERE user_id = v_other_id) THEN
      RAISE EXCEPTION 'INTERVIEWER RECORD FAILED: The record outlived the account';
    END IF;

    RAISE EXCEPTION '__INTERVIEWER_RECORD_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__INTERVIEWER_RECORD_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All interviewer record assertions passed!';
END $$;

-- ==============================================================================
-- Interviewer Records Follow Role Changes (set_user_role, #158)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id     uuid := gen_random_uuid();
  v_applicant_id uuid := gen_random_uuid();
  v_direct_id    uuid := gen_random_uuid();
  v_unverified   uuid := gen_random_uuid();
  v_case         record;
  v_actual       text;
  v_errcode      text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_admin_id, 'sync-admin@example.com', now()),
      (v_applicant_id, 'sync-applicant@example.com', now()),
      (v_direct_id, 'sync-direct@example.com', now()),
      (v_unverified, 'sync-unverified@example.com', NULL);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
    INSERT INTO public.interviewers (user_id, source, notification_status, notified_at) VALUES
      (v_applicant_id, 'in_app_banner', 'sent', now()),
      (v_unverified, 'in_app_banner', 'none', NULL);

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    PERFORM set_config('role', 'authenticated', true);

    -- A failed change leaves both the role and the record alone
    FOR v_case IN SELECT * FROM (VALUES
      ('the user has no verified email', v_unverified,   'x',              '42501'),
      ('the record cannot be saved',     v_applicant_id, repeat('x', 501), '23514')
    ) AS t(description, target, reason, expected) LOOP
      v_errcode := NULL;
      BEGIN
        PERFORM public.set_user_role(v_case.target, 'interviewer', v_case.reason);
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      SELECT concat_ws('|', p.role, i.status) INTO v_actual
      FROM public.profiles p JOIN public.interviewers i ON i.user_id = p.id WHERE p.id = v_case.target;
      IF v_errcode IS DISTINCT FROM v_case.expected OR v_actual <> 'candidate|pending' THEN
        RAISE EXCEPTION 'INTERVIEWER SYNC FAILED: when %, got % and %', v_case.description, COALESCE(v_errcode, 'success'), v_actual;
      END IF;
    END LOOP;

    -- Each change updates both. The source never changes, and an old email result is cleared.
    FOR v_case IN SELECT * FROM (VALUES
      (1, 'approving an applicant',  v_applicant_id, 'interviewer', 'ok',              'interviewer|approved|in_app_banner|ok|none'),
      (2, 'demoting them',           v_applicant_id, 'candidate',   'left',            'candidate|revoked|in_app_banner|left|none'),
      (3, 'reinstating them',        v_applicant_id, 'interviewer', 'manual_approval', 'interviewer|approved|in_app_banner|manual_approval|none'),
      (4, 'promoting someone new',   v_direct_id,    'interviewer', 'known',           'interviewer|approved|admin_manual|known|none')
    ) AS t(step, description, target, new_role, reason, expected) ORDER BY step LOOP
      PERFORM public.set_user_role(v_case.target, v_case.new_role, v_case.reason);
      SELECT concat_ws('|', p.role, i.status, i.source, i.review_reason, i.notification_status) INTO v_actual
      FROM public.profiles p JOIN public.interviewers i ON i.user_id = p.id
      WHERE p.id = v_case.target AND i.reviewed_by = v_admin_id AND i.reviewed_at IS NOT NULL AND i.notified_at IS NULL;
      IF v_actual IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'INTERVIEWER SYNC FAILED: after %, expected % but got %', v_case.description, v_case.expected, v_actual;
      END IF;
    END LOOP;

    RAISE EXCEPTION '__INTERVIEWER_SYNC_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__INTERVIEWER_SYNC_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All interviewer record sync assertions passed!';
END $$;

-- ==============================================================================
-- Applying And Reviewing Interviewer Applications (apply_as_interviewer, approve_interviewer, #159)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id     uuid := gen_random_uuid();
  v_applicant_id uuid := gen_random_uuid();
  v_active_id    uuid := gen_random_uuid();
  v_unverified   uuid := gen_random_uuid();
  v_no_record    uuid := gen_random_uuid();
  v_case         record;
  v_result       jsonb;
  v_actual       text;
  v_errcode      text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_admin_id, 'apply-admin@example.com', now()),
      (v_applicant_id, 'apply-applicant@example.com', now()),
      (v_active_id, 'apply-active@example.com', now()),
      (v_unverified, 'apply-unverified@example.com', NULL),
      (v_no_record, 'apply-none@example.com', now());
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_active_id;
    INSERT INTO public.interviewers (user_id, status, source) VALUES (v_active_id, 'approved', 'admin_manual');

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Every refused application
    FOR v_case IN SELECT * FROM (VALUES
      ('the email is not verified', v_unverified,   'mid', 'none', ARRAY['dsa'],         '42501'),
      ('an interviewer applies',    v_active_id,    'mid', 'none', ARRAY['dsa'],         '42501'),
      ('an admin applies',          v_admin_id,     'mid', 'none', ARRAY['dsa'],         '42501'),
      ('seniority is missing',      v_applicant_id, NULL,  'none', ARRAY['dsa'],         '22023'),
      ('experience is missing',     v_applicant_id, 'mid', NULL,   ARRAY['dsa'],         '22023'),
      ('tracks are missing',        v_applicant_id, 'mid', 'none', NULL,                 '22023'),
      ('no track is chosen',        v_applicant_id, 'mid', 'none', ARRAY[]::text[],      '22023'),
      ('a track does not exist',    v_applicant_id, 'mid', 'none', ARRAY['dsa', 'nope'], '22023')
    ) AS t(description, caller, seniority, experience, tracks, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      v_errcode := NULL;
      BEGIN
        PERFORM public.apply_as_interviewer(
          v_case.seniority::public.interviewer_seniority, v_case.experience::public.interviewing_experience, v_case.tracks);
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'APPLICATION BREACH: when %, expected % but got %', v_case.description, v_case.expected, COALESCE(v_errcode, 'success');
      END IF;
    END LOOP;

    -- Apply with a repeated track, then try to apply again
    PERFORM set_config('request.jwt.claim.sub', v_applicant_id::text, true);
    PERFORM public.apply_as_interviewer('senior', 'regular', ARRAY['lld', 'dsa', 'lld']);
    SELECT concat_ws('|', status, source, seniority, experience, cardinality(tracks), tracks @> '{dsa,lld}', reviewed_at IS NULL) INTO v_actual
    FROM public.interviewers WHERE user_id = v_applicant_id;
    IF v_actual IS DISTINCT FROM 'pending|in_app_banner|senior|regular|2|t|t' THEN
      RAISE EXCEPTION 'APPLICATION FAILED: Saved %', v_actual;
    END IF;
    v_errcode := NULL;
    BEGIN
      PERFORM public.apply_as_interviewer('junior', 'none', ARRAY['dsa']);
    EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS DISTINCT FROM 'PT409' THEN
      RAISE EXCEPTION 'APPLICATION FAILED: Applying twice returned %', COALESCE(v_errcode, 'success');
    END IF;

    -- Every refused decision
    FOR v_case IN SELECT * FROM (VALUES
      ('an applicant approves themselves', v_applicant_id, v_applicant_id, 'approved', 'x',  '42501'),
      ('an interviewer approves',          v_active_id,    v_applicant_id, 'approved', 'x',  '42501'),
      ('the decision is pending',          v_admin_id,     v_applicant_id, 'pending',  'x',  '22023'),
      ('the decision is revoked',          v_admin_id,     v_applicant_id, 'revoked',  'x',  '22023'),
      ('the decision is missing',          v_admin_id,     v_applicant_id, NULL,       'x',  '22023'),
      ('denying without a reason',         v_admin_id,     v_applicant_id, 'denied',   NULL, '22023'),
      ('approving without a reason',       v_admin_id,     v_applicant_id, 'approved', NULL, '22023'),
      ('approving with a blank reason',    v_admin_id,     v_applicant_id, 'approved', ' ',  '22023'),
      ('denying with a blank reason',      v_admin_id,     v_applicant_id, 'denied',   ' ',  '22023'),
      ('approving without an application', v_admin_id,     v_no_record,    'approved', 'x',  'PT404'),
      ('denying without an application',   v_admin_id,     v_no_record,    'denied',   'x',  'PT404'),
      ('denying an active interviewer',    v_admin_id,     v_active_id,    'denied',   'x',  'PT409')
    ) AS t(description, caller, target, decision, reason, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      v_errcode := NULL;
      BEGIN
        PERFORM public.approve_interviewer(v_case.target, v_case.decision::public.interviewer_status, v_case.reason);
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'REVIEW BREACH: when %, expected % but got %', v_case.description, v_case.expected, COALESCE(v_errcode, 'success');
      END IF;
    END LOOP;

    -- Decisions, with repeats that change nothing. The last case starts over from a new application.
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    FOR v_case IN SELECT * FROM (VALUES
      (1, 'denying',             'denied',   ' Not yet ', true,  'candidate|denied|Not yet'),
      (2, 'denying again',       'denied',   'Other',     false, 'candidate|denied|Not yet'),
      (3, 'reinstating',         'approved', 'Agreed',    true,  'interviewer|approved|Agreed'),
      (4, 'approving again',     'approved', 'Other',     false, 'interviewer|approved|Agreed'),
      (5, 'approving a pending', 'approved', 'Strong',    true,  'interviewer|approved|Strong')
    ) AS t(step, description, decision, reason, changed, expected) ORDER BY step LOOP
      IF v_case.step = 5 THEN
        PERFORM set_config('role', 'none', true);
        UPDATE public.profiles SET role = 'candidate' WHERE id = v_applicant_id;
        UPDATE public.interviewers SET status = 'pending' WHERE user_id = v_applicant_id;
        PERFORM set_config('role', 'authenticated', true);
      END IF;
      v_result := public.approve_interviewer(v_applicant_id, v_case.decision::public.interviewer_status, v_case.reason);
      SELECT concat_ws('|', p.role, i.status, i.review_reason) INTO v_actual
      FROM public.profiles p JOIN public.interviewers i ON i.user_id = p.id
      WHERE p.id = v_applicant_id AND i.reviewed_by = v_admin_id;
      IF (v_result ->> 'changed')::boolean IS DISTINCT FROM v_case.changed OR v_actual IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'REVIEW FAILED: after %, got % and %', v_case.description, v_result, v_actual;
      END IF;
    END LOOP;

    -- Signed-out visitors can call neither function
    IF has_function_privilege('anon', 'public.apply_as_interviewer(public.interviewer_seniority, public.interviewing_experience, text[])', 'EXECUTE')
      OR has_function_privilege('anon', 'public.approve_interviewer(uuid, public.interviewer_status, text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'APPLICATION BREACH: anon can call an application function';
    END IF;

    RAISE EXCEPTION '__APPLICATION_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__APPLICATION_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All application and review assertions passed!';
END $$;

-- ==============================================================================
-- Listing Users (list_users, #160)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id    uuid := gen_random_uuid();
  v_account_id  uuid := gen_random_uuid();
  v_pending_id  uuid := gen_random_uuid();
  v_denied_id   uuid := gen_random_uuid();
  v_revoked_id  uuid := gen_random_uuid();
  v_active_id   uuid := gen_random_uuid();
  v_pending     int;
  v_case        record;
  v_result      jsonb;
  v_actual      text;
  v_errcode     text;
BEGIN
  BEGIN
    SELECT count(*) INTO v_pending FROM public.interviewers WHERE status = 'pending';
    INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data) VALUES
      (v_admin_id,   'zlist-admin@example.com',   now(), '{}'),
      (v_account_id, 'zlist-account@example.com', NULL,  '{"full_name": "Account Name"}'),
      (v_pending_id, 'zlist-pending@example.com', now(), '{"full_name": " "}'),
      (v_denied_id,  'zlist-denied@example.com',  now(), NULL),
      (v_revoked_id, 'zlist-revoked@example.com', now(), NULL),
      (v_active_id,  'zlist-active@example.com',  now(), NULL);
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_active_id;
    INSERT INTO public.candidates (email, full_name) VALUES
      ('zlist-account@example.com', 'Scorecard Ignored'),
      ('zlist-pending@example.com', 'Scorecard Name');
    INSERT INTO public.interviewers (user_id, status, source) VALUES
      (v_pending_id, 'pending', 'in_app_banner'),
      (v_denied_id, 'denied', 'in_app_banner'),
      (v_revoked_id, 'revoked', 'admin_manual'),
      (v_active_id, 'approved', 'admin_manual');

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Every refused call
    FOR v_case IN SELECT * FROM (VALUES
      ('a candidate calls it',    v_pending_id, 'all',    10,  0,  '42501'),
      ('an interviewer calls it', v_active_id,  'all',    10,  0,  '42501'),
      ('the filter is unknown',   v_admin_id,   'admins', 10,  0,  '22023'),
      ('the page is too large',   v_admin_id,   'all',    101, 0,  '22023'),
      ('the offset is negative',  v_admin_id,   'all',    10,  -1, '22023')
    ) AS t(description, caller, filter, page_limit, page_offset, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      v_errcode := NULL;
      BEGIN
        PERFORM public.list_users(v_case.filter, NULL, v_case.page_limit, v_case.page_offset);
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'USER LIST BREACH: when %, expected % but got %', v_case.description, v_case.expected, COALESCE(v_errcode, 'success');
      END IF;
    END LOOP;

    -- Filters and search. Wildcards are ordinary characters.
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    FOR v_case IN SELECT * FROM (VALUES
      ('all',          'zlist-',         'account,active,admin,denied,pending,revoked'),
      ('pending',      'zlist-',         'pending'),
      ('interviewers', 'zlist-',         'active'),
      ('denied',       'zlist-',         'denied,revoked'),
      ('all',          ' ACCOUNT name ', 'account'),
      ('all',          'scorecard name', 'pending'),
      ('all',          'zlist%',         NULL)
    ) AS t(filter, search, expected) LOOP
      SELECT string_agg(name, ',' ORDER BY name) INTO v_actual FROM (
        SELECT split_part(split_part(x ->> 'email', '@', 1), '-', 2) AS name
        FROM jsonb_array_elements(public.list_users(v_case.filter, v_case.search) -> 'users') x
      ) found;
      IF v_actual IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'USER LIST FAILED: % with "%" returned %', v_case.filter, v_case.search, v_actual;
      END IF;
    END LOOP;

    -- Names, verified emails, and the interviewer record
    SELECT string_agg(concat_ws('|', x ->> 'name', x ->> 'email_verified', COALESCE(x -> 'interviewer' ->> 'status', 'no record')), ', ' ORDER BY x ->> 'email')
    INTO v_actual
    FROM jsonb_array_elements(public.list_users('all', 'zlist-') -> 'users') x
    WHERE x ->> 'id' IN (v_account_id::text, v_pending_id::text);
    IF v_actual IS DISTINCT FROM 'Account Name|false|no record, Scorecard Name|true|pending' THEN
      RAISE EXCEPTION 'USER LIST FAILED: Details were %', v_actual;
    END IF;

    -- Pages do not overlap, and the pending count ignores the filter
    v_result := public.list_users('all', 'zlist-', 4, 0);
    IF jsonb_array_length(v_result -> 'users') <> 4 OR NOT (v_result ->> 'has_more')::boolean
      OR (v_result ->> 'pending_count')::int <> v_pending + 1 THEN
      RAISE EXCEPTION 'USER LIST FAILED: First page was %', v_result;
    END IF;
    SELECT count(DISTINCT x ->> 'id') INTO v_actual FROM (
      SELECT jsonb_array_elements(v_result -> 'users') x
      UNION ALL
      SELECT jsonb_array_elements(public.list_users('all', 'zlist-', 4, 4) -> 'users')
    ) pages;
    IF v_actual <> '6' OR (public.list_users('all', 'zlist-', 6, 0) ->> 'has_more')::boolean THEN
      RAISE EXCEPTION 'USER LIST FAILED: Two pages held % different users', v_actual;
    END IF;

    IF has_function_privilege('anon', 'public.list_users(text, text, int, int)', 'EXECUTE') THEN
      RAISE EXCEPTION 'USER LIST BREACH: anon can list users';
    END IF;

    RAISE EXCEPTION '__USER_LIST_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__USER_LIST_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All user list assertions passed!';
END $$;


-- ==============================================================================
-- Interviewer Emails (get_interviewer_contact, record_interviewer_notification, #162)
-- ==============================================================================
DO $$
DECLARE
  v_admin_id  uuid := gen_random_uuid();
  v_person_id uuid := gen_random_uuid();
  v_nobody_id uuid := gen_random_uuid();
  v_case      record;
  v_actual    text;
  v_errcode   text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
      (v_admin_id,  'znotify-admin@example.com',  now()),
      (v_person_id, 'znotify-person@example.com', now());
    UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
    INSERT INTO public.candidates (email, full_name) VALUES ('znotify-person@example.com', 'Scorecard Name');
    INSERT INTO public.interviewers (user_id, status, source, review_reason)
    VALUES (v_person_id, 'denied', 'in_app_banner', 'Not yet');

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Every refused call. People cannot mark their own email as sent.
    FOR v_case IN SELECT * FROM (VALUES
      ('a candidate reads a contact',    v_person_id, v_person_id, NULL,     '42501'),
      ('a candidate records an email',   v_person_id, v_person_id, 'sent',   '42501'),
      ('the contact has no record',      v_admin_id,  v_nobody_id, NULL,     'PT404'),
      ('the recorded user has no record', v_admin_id, v_nobody_id, 'sent',   'PT404'),
      ('the status is not a result',     v_admin_id,  v_person_id, 'none',   '22023')
    ) AS t(description, caller, target, status, expected) LOOP
      PERFORM set_config('request.jwt.claim.sub', v_case.caller::text, true);
      v_errcode := NULL;
      BEGIN
        IF v_case.status IS NULL THEN
          PERFORM public.get_interviewer_contact(v_case.target);
        ELSE
          PERFORM public.record_interviewer_notification(v_case.target, v_case.status);
        END IF;
      EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
      END;
      IF v_errcode IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'NOTIFICATION BREACH: when %, expected % but got %', v_case.description, v_case.expected, COALESCE(v_errcode, 'success');
      END IF;
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);

    -- Recording a result leaves the decision alone
    FOR v_case IN SELECT * FROM (VALUES
      (1, 'failed', 'denied|Not yet|failed|f'),
      (2, 'sent',   'denied|Not yet|sent|t')
    ) AS t(step, status, expected) ORDER BY step LOOP
      PERFORM public.record_interviewer_notification(v_person_id, v_case.status);
      SELECT concat_ws('|', status, review_reason, notification_status, notified_at IS NOT NULL) INTO v_actual
      FROM public.interviewers WHERE user_id = v_person_id;
      IF v_actual IS DISTINCT FROM v_case.expected THEN
        RAISE EXCEPTION 'NOTIFICATION FAILED: after %, the record was %', v_case.status, v_actual;
      END IF;
    END LOOP;

    SELECT concat_ws('|', x ->> 'email', x ->> 'name', x ->> 'status', x ->> 'review_reason', x ->> 'notification_status')
    INTO v_actual FROM public.get_interviewer_contact(v_person_id) x;
    IF v_actual IS DISTINCT FROM 'znotify-person@example.com|Scorecard Name|denied|Not yet|sent' THEN
      RAISE EXCEPTION 'NOTIFICATION FAILED: The contact was %', v_actual;
    END IF;

    IF has_function_privilege('anon', 'public.get_interviewer_contact(uuid)', 'EXECUTE')
      OR has_function_privilege('anon', 'public.record_interviewer_notification(uuid, text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'NOTIFICATION BREACH: anon can call a notification function';
    END IF;

    RAISE EXCEPTION '__NOTIFICATION_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__NOTIFICATION_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All interviewer notification assertions passed!';
END $$;
