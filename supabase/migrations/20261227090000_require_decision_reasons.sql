-- Every role change and application decision needs a reason (#170).
-- p_reason keeps its NULL default, so leaving it out gives a clear error. Who can call these does not change.

CREATE OR REPLACE FUNCTION public.set_user_role(
  p_user_id uuid,
  p_role    text,
  p_reason  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old_role text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: only admins can change roles' USING ERRCODE = '42501';
  END IF;

  IF p_role IS NULL OR p_role NOT IN ('candidate', 'interviewer') THEN
    RAISE EXCEPTION 'Invalid role: must be candidate or interviewer' USING ERRCODE = '22023';
  END IF;

  IF NULLIF(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  -- Lock the row so two changes at once are recorded in order
  SELECT role INTO v_old_role FROM public.profiles WHERE id = p_user_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'PT404';
  END IF;

  IF v_old_role = 'admin' THEN
    RAISE EXCEPTION 'Forbidden: cannot change the role of an admin' USING ERRCODE = '42501';
  END IF;

  IF v_old_role = p_role THEN
    RETURN jsonb_build_object('user_id', p_user_id, 'role', p_role, 'changed', false);
  END IF;

  IF p_role = 'interviewer' AND NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = p_user_id AND email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Forbidden: this user has not verified their email' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles SET role = p_role WHERE id = p_user_id;

  INSERT INTO public.role_change_audit (target_user_id, actor_id, old_role, new_role, reason)
  VALUES (p_user_id, auth.uid(), v_old_role, p_role, trim(p_reason));

  -- Keep the interviewer record in step with the role
  IF p_role = 'interviewer' THEN
    INSERT INTO public.interviewers (user_id, status, source, reviewed_by, reviewed_at, review_reason)
    VALUES (p_user_id, 'approved', 'admin_manual', auth.uid(), now(), trim(p_reason))
    ON CONFLICT (user_id) DO UPDATE
      SET status = 'approved', reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at,
          review_reason = EXCLUDED.review_reason, notification_status = 'none', notified_at = NULL;
  ELSE
    UPDATE public.interviewers
    SET status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now(),
        review_reason = trim(p_reason), notification_status = 'none', notified_at = NULL
    WHERE user_id = p_user_id AND status = 'approved';
  END IF;

  RETURN jsonb_build_object('user_id', p_user_id, 'role', p_role, 'changed', true);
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

  IF NULLIF(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.interviewers WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'No application found' USING ERRCODE = 'PT404';
  END IF;

  -- set_user_role updates the role, the history, and the interviewer record together
  IF p_decision = 'approved' THEN
    RETURN public.set_user_role(p_user_id, 'interviewer', p_reason);
  END IF;

  -- If two admins decide at once, only the first finds a pending application
  UPDATE public.interviewers
  SET status = 'denied', review_reason = trim(p_reason),
      reviewed_by = auth.uid(), reviewed_at = now()
  WHERE user_id = p_user_id AND status = 'pending';

  IF FOUND THEN
    RETURN jsonb_build_object('user_id', p_user_id, 'changed', true);
  END IF;

  -- Not pending: repeating a denial changes nothing, anything else is refused
  SELECT status INTO v_status FROM public.interviewers WHERE user_id = p_user_id;
  IF v_status = 'denied' THEN
    RETURN jsonb_build_object('user_id', p_user_id, 'changed', false);
  END IF;
  RAISE EXCEPTION 'There is no pending application to deny' USING ERRCODE = 'PT409';
END;
$$;
