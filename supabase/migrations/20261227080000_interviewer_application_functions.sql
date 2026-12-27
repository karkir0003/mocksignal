-- Candidates apply to become interviewers, and admins approve or deny them (#159).

-- Creates the caller's own pending application. The caller cannot set the status, source, or review fields.
CREATE OR REPLACE FUNCTION public.apply_as_interviewer(
  p_seniority  public.interviewer_seniority,
  p_experience public.interviewing_experience,
  p_tracks     text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE p.id = auth.uid() AND p.role = 'candidate' AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Forbidden: only candidates with a verified email can apply' USING ERRCODE = '42501';
  END IF;

  IF p_seniority IS NULL OR p_experience IS NULL THEN
    RAISE EXCEPTION 'Seniority and interviewing experience are required' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(cardinality(p_tracks), 0) = 0 OR EXISTS (
    SELECT 1 FROM unnest(p_tracks) AS t(slug)
    WHERE NOT EXISTS (SELECT 1 FROM public.interview_types it WHERE it.slug = t.slug AND it.is_active)
  ) THEN
    RAISE EXCEPTION 'Choose at least one valid track' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.interviewers (user_id, source, seniority, experience, tracks)
  VALUES (auth.uid(), 'in_app_banner', p_seniority, p_experience, ARRAY(SELECT DISTINCT unnest(p_tracks)))
  ON CONFLICT (user_id) DO NOTHING;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You have already applied' USING ERRCODE = 'PT409';
  END IF;
END;
$$;

-- Approves or denies someone who applied. To add someone who never applied, use set_user_role.
CREATE OR REPLACE FUNCTION public.approve_interviewer(
  p_user_id  uuid,
  p_decision public.interviewer_status,
  p_reason   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status public.interviewer_status;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: only admins can review interviewers' USING ERRCODE = '42501';
  END IF;

  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'denied') THEN
    RAISE EXCEPTION 'Invalid decision: must be approved or denied' USING ERRCODE = '22023';
  END IF;

  -- The applicant sees this reason. Approvals without one get a default below.
  IF p_decision = 'denied' AND NULLIF(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A reason is required to deny an application' USING ERRCODE = '22023';
  END IF;

  SELECT status INTO v_status FROM public.interviewers WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No application found' USING ERRCODE = 'PT404';
  END IF;

  -- set_user_role updates the role, the history, and the interviewer record together
  IF p_decision = 'approved' THEN
    RETURN public.set_user_role(p_user_id, 'interviewer', COALESCE(
      NULLIF(trim(p_reason), ''),
      CASE WHEN v_status = 'pending' THEN 'application_approved' ELSE 'manual_approval' END
    ));
  END IF;

  -- If two admins decide at once, only the first finds a pending application
  UPDATE public.interviewers
  SET status = 'denied', review_reason = trim(p_reason),
      reviewed_by = auth.uid(), reviewed_at = now()
  WHERE user_id = p_user_id AND status = 'pending';

  IF FOUND THEN
    RETURN jsonb_build_object('user_id', p_user_id, 'changed', true);
  END IF;

  -- Read again: another admin may have just decided
  SELECT status INTO v_status FROM public.interviewers WHERE user_id = p_user_id;
  IF v_status = 'denied' THEN
    RETURN jsonb_build_object('user_id', p_user_id, 'changed', false);
  END IF;
  RAISE EXCEPTION 'There is no pending application to deny' USING ERRCODE = 'PT409';
END;
$$;

-- New functions are open to every API role by default
REVOKE ALL ON FUNCTION
  public.apply_as_interviewer(public.interviewer_seniority, public.interviewing_experience, text[]),
  public.approve_interviewer(uuid, public.interviewer_status, text)
FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION
  public.apply_as_interviewer(public.interviewer_seniority, public.interviewing_experience, text[]),
  public.approve_interviewer(uuid, public.interviewer_status, text)
TO authenticated;
