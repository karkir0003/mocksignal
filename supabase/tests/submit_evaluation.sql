-- ==============================================================================
-- Automated Atomic Submit RPC Verification Test (public.submit_evaluation)
-- ==============================================================================
-- Runs inside a rolled-back subtransaction so test records never pollute the DB.
-- ==============================================================================
DO $$
DECLARE
  v_admin_id          uuid;
  v_candidate_id      uuid;
  v_track_id          uuid;
  v_other_track_id    uuid;
  v_other_question_id uuid;
  v_valid_scores      jsonb;
  v_invalid_scores    jsonb;
  v_partial_scores    jsonb;
  v_result            jsonb;
  v_eval_id           uuid;
  v_first_question_id uuid;
  v_count             int;
  v_interviewer_id    uuid;
  v_candidate_name    text;
  v_raised_errcode    text;
  v_title_variant     text;
  v_save_to_bank      boolean;
  v_test_email        text := 'rpc-test-candidate@example.com';
  v_test_question     text := 'RPC Test Custom Question 9999';
  v_rollback_email    text := 'rpc-rollback-candidate@example.com';
  v_rollback_question text := 'RPC Rollback Question 9999';
BEGIN
  -- Setup synthetic accounts and active track/rubric data
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id INTO v_candidate_id FROM public.profiles
  WHERE role = 'candidate' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;

  SELECT it.id
    INTO v_track_id
  FROM public.interview_types it
  WHERE it.is_active = true
    AND EXISTS (
      SELECT 1 FROM public.rubric_criteria rc
      WHERE rc.interview_type_id = it.id AND rc.is_active = true
    )
  ORDER BY it.display_order
  LIMIT 1;

  SELECT it.id
    INTO v_other_track_id
  FROM public.interview_types it
  WHERE it.id <> v_track_id
    AND EXISTS (
      SELECT 1 FROM public.questions q
      WHERE q.interview_type_id = it.id
    )
  LIMIT 1;

  IF v_admin_id IS NULL OR v_candidate_id IS NULL OR v_track_id IS NULL THEN
    RAISE EXCEPTION 'RPC TEST SETUP FAILED: Missing admin, candidate, or active track with rubric criteria';
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object(
      'criterion_key', rc.criterion_key,
      'score', 4,
      'justification', 'Solid performance'
    )
  )
    INTO v_valid_scores
  FROM public.rubric_criteria rc
  WHERE rc.interview_type_id = v_track_id
    AND rc.is_active = true;

  -- Build an invalid scores payload (score = 6)
  SELECT jsonb_agg(
    jsonb_build_object(
      'criterion_key', elem ->> 'criterion_key',
      'score', CASE WHEN ord = 1 THEN 6 ELSE 4 END,
      'justification', 'Test'
    )
  )
    INTO v_invalid_scores
  FROM jsonb_array_elements(v_valid_scores) WITH ORDINALITY AS t(elem, ord);

  -- Build a partial scores payload (drops one criterion)
  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    INTO v_partial_scores
  FROM jsonb_array_elements(v_valid_scores) WITH ORDINALITY AS t(elem, ord)
  WHERE ord > 1;

  -- Wrap all test mutations so they roll back cleanly at the end
  BEGIN
    -- TEST 1: anon CANNOT execute submit_evaluation
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claim.role', 'anon', true);
    PERFORM set_config('role', 'anon', true);

    v_raised_errcode := NULL;
    BEGIN
      PERFORM public.submit_evaluation(
        v_rollback_email, 'Anon User', v_track_id, NULL, v_rollback_question,
        true, 'Hire', 'Feedback', current_date, v_valid_scores
      );
    EXCEPTION WHEN OTHERS THEN
      v_raised_errcode := SQLSTATE;
    END;

    IF v_raised_errcode IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'RPC SECURITY BREACH: Expected 42501 for anon, got %', COALESCE(v_raised_errcode, 'NO ERROR');
    END IF;

    -- TEST 2: candidate CANNOT execute submit_evaluation
    PERFORM set_config('request.jwt.claim.sub', v_candidate_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    v_raised_errcode := NULL;
    BEGIN
      PERFORM public.submit_evaluation(
        v_rollback_email, 'Cand User', v_track_id, NULL, v_rollback_question,
        true, 'Hire', 'Feedback', current_date, v_valid_scores
      );
    EXCEPTION WHEN OTHERS THEN
      v_raised_errcode := SQLSTATE;
    END;

    IF v_raised_errcode IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'RPC SECURITY BREACH: Expected 42501 for candidate, got %', COALESCE(v_raised_errcode, 'NO ERROR');
    END IF;

    -- Switch to admin for functional, validation, and rollback tests
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- TEST 3: Admin happy path with new custom question saved to bank
    v_result := public.submit_evaluation(
      '  RPC-Test-Candidate@Example.COM  ',
      'Initial Name',
      v_track_id,
      NULL,
      v_test_question,
      true,
      'Hire',
      'Great work overall.',
      current_date,
      v_valid_scores
    );

    v_eval_id := (v_result ->> 'evaluation_id')::uuid;
    v_first_question_id := (v_result ->> 'question_id')::uuid;

    IF (v_result ->> 'question_created')::boolean IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected question_created = true, got %', v_result;
    END IF;

    SELECT e.interviewer_id INTO v_interviewer_id FROM public.evaluations e WHERE e.id = v_eval_id;
    IF v_interviewer_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected interviewer_id %, got %', v_admin_id, v_interviewer_id;
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.evaluation_scores WHERE evaluation_id = v_eval_id;
    IF v_count <> jsonb_array_length(v_valid_scores) THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected % scores, got %', jsonb_array_length(v_valid_scores), v_count;
    END IF;

    -- TEST 4: Duplicate email updates full_name; bank question selected by id is linked
    v_result := public.submit_evaluation(
      v_test_email,
      'Updated Name',
      v_track_id,
      v_first_question_id,
      NULL,
      false,
      'Strong Hire',
      'Even better second run.',
      current_date,
      v_valid_scores
    );

    IF (v_result ->> 'question_id')::uuid IS DISTINCT FROM v_first_question_id
       OR (v_result ->> 'question_created')::boolean IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected existing question_id % and question_created = false, got %', v_first_question_id, v_result;
    END IF;

    SELECT c.full_name INTO v_candidate_name FROM public.candidates c WHERE c.email = v_test_email;
    IF v_candidate_name IS DISTINCT FROM 'Updated Name' THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected candidate full_name Updated Name, got %', v_candidate_name;
    END IF;

    -- TEST 4b: Custom title matching an ACTIVE bank question (any casing/padding, saved or not)
    -- is rejected with PT409 and writes nothing
    FOREACH v_title_variant IN ARRAY ARRAY[
      v_test_question, lower(v_test_question), '  ' || upper(v_test_question) || '  '
    ] LOOP
      FOREACH v_save_to_bank IN ARRAY ARRAY[true, false] LOOP
        v_raised_errcode := NULL;
        BEGIN
          PERFORM public.submit_evaluation(
            v_rollback_email, 'Rollback User', v_track_id, NULL, v_title_variant,
            v_save_to_bank, 'Hire', 'Duplicate title test.', current_date, v_valid_scores
          );
        EXCEPTION WHEN OTHERS THEN
          v_raised_errcode := SQLSTATE;
        END;

        IF v_raised_errcode IS DISTINCT FROM 'PT409' THEN
          RAISE EXCEPTION 'RPC TEST FAILED: Expected PT409 for duplicate title "%" (save = %), got %',
            v_title_variant, v_save_to_bank, COALESCE(v_raised_errcode, 'NO ERROR');
        END IF;
      END LOOP;
    END LOOP;

    SELECT COUNT(*) INTO v_count FROM public.candidates WHERE email = v_rollback_email;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'RPC ATOMICITY BREACH: Candidate row written for a rejected duplicate title!';
    END IF;

    -- TEST 4c: Custom title matching an INACTIVE question links to it, keeps it inactive,
    -- and snapshots the existing row's title
    UPDATE public.questions SET is_active = false WHERE id = v_first_question_id;

    FOREACH v_save_to_bank IN ARRAY ARRAY[true, false] LOOP
      v_result := public.submit_evaluation(
        v_test_email, 'Updated Name', v_track_id, NULL, '  ' || lower(v_test_question) || '  ',
        v_save_to_bank, 'Hire', 'Inactive match test.', current_date, v_valid_scores
      );

      IF (v_result ->> 'question_id')::uuid IS DISTINCT FROM v_first_question_id
         OR (v_result ->> 'question_created')::boolean IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'RPC TEST FAILED: Expected link to inactive question % (save = %), got %', v_first_question_id, v_save_to_bank, v_result;
      END IF;

      SELECT COUNT(*) INTO v_count
      FROM public.evaluations e
      JOIN public.questions q ON q.id = e.question_id
      WHERE e.id = (v_result ->> 'evaluation_id')::uuid
        AND e.question_title = v_test_question
        AND q.is_active = false;
      IF v_count <> 1 THEN
        RAISE EXCEPTION 'RPC TEST FAILED: Inactive match must keep the question inactive and snapshot its title (save = %)', v_save_to_bank;
      END IF;
    END LOOP;

    -- TEST 5: Custom question NOT saved to bank is stored inactive and attributed to the caller
    v_result := public.submit_evaluation(
      v_test_email,
      'Updated Name',
      v_track_id,
      NULL,
      'Ad-hoc Unsaved Prompt',
      false,
      'Partial Hire',
      'Unsaved prompt feedback.',
      NULL,
      v_valid_scores
    );

    SELECT COUNT(*) INTO v_count FROM public.questions
    WHERE id = (v_result ->> 'question_id')::uuid AND is_active = false AND created_by = v_admin_id;
    IF v_count <> 1 OR (v_result ->> 'question_created')::boolean IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected an inactive question created by the caller, got %', v_result;
    END IF;

    -- TEST 6: Question from wrong interview_type_id rejected with 22023
    IF v_other_track_id IS NOT NULL THEN
      SELECT q.id INTO v_other_question_id FROM public.questions q WHERE q.interview_type_id = v_other_track_id LIMIT 1;
      v_raised_errcode := NULL;
      BEGIN
        PERFORM public.submit_evaluation(
          v_test_email, 'Updated Name', v_track_id, v_other_question_id, NULL,
          false, 'Hire', 'Mismatch test.', current_date, v_valid_scores
        );
      EXCEPTION WHEN OTHERS THEN
        v_raised_errcode := SQLSTATE;
      END;

      IF v_raised_errcode IS DISTINCT FROM '22023' THEN
        RAISE EXCEPTION 'RPC TEST FAILED: Expected 22023 for mismatched question_id, got %', COALESCE(v_raised_errcode, 'NO ERROR');
      END IF;
    END IF;

    -- TEST 7: Incomplete rubric scores rejected with 22023 (when track has > 1 criterion)
    IF jsonb_array_length(v_valid_scores) > 1 THEN
      v_raised_errcode := NULL;
      BEGIN
        PERFORM public.submit_evaluation(
          v_rollback_email, 'Rollback User', v_track_id, NULL, v_rollback_question,
          true, 'Hire', 'Partial scores test.', current_date, v_partial_scores
        );
      EXCEPTION WHEN OTHERS THEN
        v_raised_errcode := SQLSTATE;
      END;

      IF v_raised_errcode IS DISTINCT FROM '22023' THEN
        RAISE EXCEPTION 'RPC TEST FAILED: Expected 22023 for incomplete rubric scores, got %', COALESCE(v_raised_errcode, 'NO ERROR');
      END IF;
    END IF;

    -- TEST 8: Atomic rollback on invalid score (score = 6) leaves ZERO orphaned rows
    v_raised_errcode := NULL;
    BEGIN
      PERFORM public.submit_evaluation(
        v_rollback_email, 'Rollback User', v_track_id, NULL, v_rollback_question,
        true, 'Hire', 'Rollback test.', current_date, v_invalid_scores
      );
    EXCEPTION WHEN OTHERS THEN
      v_raised_errcode := SQLSTATE;
    END;

    IF v_raised_errcode IS DISTINCT FROM '22023' THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected 22023 for score = 6, got %', COALESCE(v_raised_errcode, 'NO ERROR');
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.candidates WHERE email = v_rollback_email;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'RPC ATOMICITY BREACH: Orphaned candidate row found after failed submission!';
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.questions WHERE title = v_rollback_question;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'RPC ATOMICITY BREACH: Orphaned question row found after failed submission!';
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.evaluations WHERE question_title = v_rollback_question;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'RPC ATOMICITY BREACH: Orphaned evaluation row found after failed submission!';
    END IF;

    -- TEST 9: Admins may grade themselves (used for test runs); interviewers may not, see below
    v_result := public.submit_evaluation(
      (SELECT email FROM public.profiles WHERE id = v_admin_id),
      'Admin Self Test', v_track_id, v_first_question_id, NULL,
      false, 'Hire', 'Self test.', current_date, v_valid_scores
    );

    SELECT COUNT(*) INTO v_count
    FROM public.evaluations
    WHERE id = (v_result ->> 'evaluation_id')::uuid AND interviewer_id = v_admin_id;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'RPC TEST FAILED: Expected admin self-evaluation to be saved, got %', v_result;
    END IF;

    -- Deliberately roll back all test mutations
    RAISE EXCEPTION '__RPC_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__RPC_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All public.submit_evaluation RPC security, validation, idempotency, and atomicity assertions passed!';
END $$;

-- ==============================================================================
-- Interviewer Custom Question Rules (public.submit_evaluation, #124)
-- ==============================================================================
-- Temporarily makes a candidate an interviewer inside a rolled-back subtransaction.
DO $$
DECLARE
  v_admin_id        uuid;
  v_interviewer_id  uuid;
  v_interviewer_email text;
  v_track_id        uuid;
  v_scores          jsonb;
  v_result          jsonb;
  v_question_id     uuid;
  v_count           int;
  v_name            text;
  v_errcode         text;
  v_title           text := 'Interviewer Test Prompt 9999';
  v_email           text := 'interviewer-rpc-test@example.com';
BEGIN
  SELECT id INTO v_admin_id FROM public.profiles
  WHERE role = 'admin' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;
  SELECT id, email INTO v_interviewer_id, v_interviewer_email
  FROM public.profiles
  WHERE role = 'candidate' AND id IN (SELECT id FROM auth.users WHERE email_confirmed_at IS NOT NULL) LIMIT 1;

  SELECT rc.interview_type_id,
         jsonb_agg(jsonb_build_object('criterion_key', rc.criterion_key, 'score', 4))
    INTO v_track_id, v_scores
  FROM public.rubric_criteria rc
  JOIN public.interview_types it ON it.id = rc.interview_type_id AND it.is_active = true
  WHERE rc.is_active = true
  GROUP BY rc.interview_type_id
  LIMIT 1;

  IF v_admin_id IS NULL OR v_interviewer_id IS NULL OR v_track_id IS NULL THEN
    RAISE EXCEPTION 'INTERVIEWER TEST SETUP FAILED: Missing admin, candidate, or track';
  END IF;

  BEGIN
    UPDATE public.profiles SET role = 'interviewer' WHERE id = v_interviewer_id;
    INSERT INTO public.candidates (email, full_name) VALUES (v_email, 'Original Name');

    PERFORM set_config('request.jwt.claim.sub', v_interviewer_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('role', 'authenticated', true);

    -- Unmatched title: stored inactive, attributed to the interviewer, not reported as a bank question
    v_result := public.submit_evaluation(
      v_email, 'Renamed By Interviewer', v_track_id, NULL, v_title, false,
      'Hire', 'Feedback', current_date, v_scores
    );
    v_question_id := (v_result ->> 'question_id')::uuid;
    IF v_question_id IS NULL OR (v_result ->> 'question_created')::boolean IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'INTERVIEWER TEST FAILED: Unexpected custom question result %', v_result;
    END IF;

    -- Same title again reuses the row
    v_result := public.submit_evaluation(
      v_email, 'Original Name', v_track_id, NULL, upper(v_title), false,
      'Hire', 'Feedback', current_date, v_scores
    );
    IF (v_result ->> 'question_id')::uuid IS DISTINCT FROM v_question_id THEN
      RAISE EXCEPTION 'INTERVIEWER TEST FAILED: Expected reused question %, got %', v_question_id, v_result;
    END IF;

    -- Saving to the bank is rejected
    v_errcode := NULL;
    BEGIN
      PERFORM public.submit_evaluation(
        v_email, 'Original Name', v_track_id, NULL, v_title || ' bank', true,
        'Hire', 'Feedback', current_date, v_scores
      );
    EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'SECURITY BREACH: Interviewer save-to-bank expected 42501, got %', COALESCE(v_errcode, 'NO ERROR');
    END IF;

    -- Self-grading is rejected
    v_errcode := NULL;
    BEGIN
      PERFORM public.submit_evaluation(
        '  ' || upper(v_interviewer_email) || ' ', 'Self', v_track_id, NULL, v_title, false,
        'Strong Hire', 'Feedback', current_date, v_scores
      );
    EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'SECURITY BREACH: Interviewer self-grading expected 42501, got %', COALESCE(v_errcode, 'NO ERROR');
    END IF;

    -- Interviewers cannot insert into the bank directly
    v_errcode := NULL;
    BEGIN
      INSERT INTO public.questions (interview_type_id, title) VALUES (v_track_id, v_title || ' direct');
    EXCEPTION WHEN OTHERS THEN v_errcode := SQLSTATE;
    END;
    IF v_errcode IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'SECURITY BREACH: Interviewer direct question insert expected 42501, got %', COALESCE(v_errcode, 'NO ERROR');
    END IF;

    -- Verify stored rows as an admin; a direct admin insert records its creator by default
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);

    SELECT COUNT(*) INTO v_count FROM public.questions
    WHERE id = v_question_id AND title = v_title AND is_active = false AND created_by = v_interviewer_id;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'INTERVIEWER TEST FAILED: Custom question must be inactive and created by the interviewer';
    END IF;

    SELECT full_name INTO v_name FROM public.candidates WHERE email = v_email;
    IF v_name IS DISTINCT FROM 'Original Name' THEN
      RAISE EXCEPTION 'SECURITY BREACH: Interviewer renamed an existing candidate to %', v_name;
    END IF;

    INSERT INTO public.questions (interview_type_id, title) VALUES (v_track_id, v_title || ' admin');
    SELECT COUNT(*) INTO v_count FROM public.questions
    WHERE title = v_title || ' admin' AND created_by = v_admin_id;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'INTERVIEWER TEST FAILED: Admin question insert did not record created_by';
    END IF;

    RAISE EXCEPTION '__INTERVIEWER_TEST_ROLLBACK__';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM <> '__INTERVIEWER_TEST_ROLLBACK__' THEN
        RAISE;
      END IF;
  END;

  RAISE NOTICE 'SUCCESS: All interviewer custom question assertions passed!';
END $$;
