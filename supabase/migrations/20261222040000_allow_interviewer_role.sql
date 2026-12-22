-- Allow the interviewer role (#134). Existing users keep their role and new signups stay candidates.
-- The access rules that use is_interviewer() follow in #11 and #135.

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('admin', 'interviewer', 'candidate'));

-- True only for the interviewer role; admins are covered by is_admin().
-- SECURITY DEFINER so access rules can check the caller's role without going through profiles RLS.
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
  );
$$;

REVOKE ALL ON FUNCTION public.is_interviewer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_interviewer() TO authenticated;
