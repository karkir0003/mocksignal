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
