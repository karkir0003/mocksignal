-- Every role change also updates the interviewer record, so the two always agree (#158).

-- Moves a user between candidate and interviewer. Admins are only created or removed in the SQL editor.
-- Same parameters as before, so who can call it does not change.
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
  VALUES (p_user_id, auth.uid(), v_old_role, p_role, NULLIF(trim(p_reason), ''));

  -- Keep the interviewer record in step with the role
  IF p_role = 'interviewer' THEN
    INSERT INTO public.interviewers (user_id, status, source, reviewed_by, reviewed_at, review_reason)
    VALUES (p_user_id, 'approved', 'admin_manual', auth.uid(), now(), NULLIF(trim(p_reason), ''))
    ON CONFLICT (user_id) DO UPDATE
      SET status = 'approved', reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at,
          review_reason = EXCLUDED.review_reason, notification_status = 'none', notified_at = NULL;
  ELSE
    UPDATE public.interviewers
    SET status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now(),
        review_reason = NULLIF(trim(p_reason), ''), notification_status = 'none', notified_at = NULL
    WHERE user_id = p_user_id AND status = 'approved';
  END IF;

  RETURN jsonb_build_object('user_id', p_user_id, 'role', p_role, 'changed', true);
END;
$$;

-- Everyone who is already an interviewer gets a record
INSERT INTO public.interviewers (user_id, status, source)
SELECT id, 'approved', 'admin_manual' FROM public.profiles WHERE role = 'interviewer'
ON CONFLICT (user_id) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.interviewers i ON i.user_id = p.id
    WHERE (p.role = 'interviewer' AND i.status IS DISTINCT FROM 'approved')
       OR (p.role = 'candidate' AND i.status = 'approved')
  ) THEN
    RAISE EXCEPTION 'An interviewer record does not match its role';
  END IF;
END $$;
