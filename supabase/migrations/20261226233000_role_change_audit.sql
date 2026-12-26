-- Every role change made through the app is recorded (#147).

-- No foreign keys on the user IDs, so the history survives account deletion
CREATE TABLE IF NOT EXISTS public.role_change_audit (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NOT NULL,
  actor_id       uuid NOT NULL,
  old_role       text NOT NULL,
  new_role       text NOT NULL,
  reason         text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.role_change_audit ENABLE ROW LEVEL SECURITY;

-- New tables are open to every API role by default. Admins may read this one; only set_user_role writes to it.
REVOKE ALL ON public.role_change_audit FROM anon, authenticated, service_role;
GRANT SELECT ON public.role_change_audit TO authenticated;

DROP POLICY IF EXISTS "Admin read role changes" ON public.role_change_audit;
CREATE POLICY "Admin read role changes" ON public.role_change_audit
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

-- Moves a user between candidate and interviewer. Admins are only created or removed in the SQL editor.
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

  RETURN jsonb_build_object('user_id', p_user_id, 'role', p_role, 'changed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, text, text) TO authenticated;

-- set_user_role is now the only way to change a role through the API
REVOKE UPDATE, TRUNCATE ON public.profiles FROM authenticated;
