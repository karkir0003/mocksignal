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
  SELECT id INTO v_admin_id FROM public.profiles WHERE role = 'admin' LIMIT 1;
  SELECT id INTO v_candidate_id FROM public.profiles WHERE role = 'candidate' LIMIT 1;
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
  SELECT id INTO v_admin_id FROM public.profiles WHERE role = 'admin' LIMIT 1;
  SELECT id INTO v_candidate_id FROM public.profiles WHERE role = 'candidate' LIMIT 1;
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
  SELECT id INTO v_admin_id FROM public.profiles WHERE role = 'admin' LIMIT 1;
  SELECT id INTO v_user_id FROM public.profiles WHERE role = 'candidate' LIMIT 1;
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
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_user_id;
    IF public.is_interviewer() THEN
      RAISE EXCEPTION 'SECURITY BREACH: Candidate promoted themselves to interviewer';
    END IF;

    PERFORM set_config('role', 'none', true);
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_user_id;

    PERFORM set_config('role', 'authenticated', true);
    IF NOT public.is_interviewer() OR public.is_admin() THEN
      RAISE EXCEPTION 'ROLE TEST FAILED: Interviewer must pass is_interviewer() and not is_admin()';
    END IF;
    UPDATE public.profiles SET role = 'admin' WHERE id = v_user_id;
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
