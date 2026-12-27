-- Lets the Worker email people about interviewer decisions and record the result (#162).

-- What a decision email needs. A function is needed because account names live in auth.users, which the API cannot read.
CREATE OR REPLACE FUNCTION public.get_interviewer_contact(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_contact jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: only admins can contact interviewers' USING ERRCODE = '42501';
  END IF;

  -- The account name, or else the name on their scorecards, as in list_users
  SELECT jsonb_build_object(
    'email', p.email,
    'name', COALESCE(NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''), c.full_name),
    'status', i.status,
    'review_reason', i.review_reason,
    'notification_status', i.notification_status
  ) INTO v_contact
  FROM public.interviewers i
  JOIN public.profiles p ON p.id = i.user_id
  JOIN auth.users u ON u.id = i.user_id
  LEFT JOIN public.candidates c ON c.email = p.email
  WHERE i.user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No interviewer record found' USING ERRCODE = 'PT404';
  END IF;

  RETURN v_contact;
END;
$$;

-- Saves whether the latest decision email was sent. It never changes the decision itself.
CREATE OR REPLACE FUNCTION public.record_interviewer_notification(p_user_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: only admins can record notifications' USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('sent', 'failed') THEN
    RAISE EXCEPTION 'Invalid status: must be sent or failed' USING ERRCODE = '22023';
  END IF;

  UPDATE public.interviewers
  SET notification_status = p_status,
      notified_at = CASE WHEN p_status = 'sent' THEN now() END
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No interviewer record found' USING ERRCODE = 'PT404';
  END IF;

  RETURN jsonb_build_object('user_id', p_user_id, 'notification_status', p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.get_interviewer_contact(uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.record_interviewer_notification(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_interviewer_contact(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_interviewer_notification(uuid, text) TO authenticated;
