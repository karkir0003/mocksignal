-- Only show candidates feedback once they have proved they own the email address (#55).
-- The rules used the email in the login token, which is present even when it was never confirmed.

-- The caller's email, or NULL if it is not confirmed. Reads auth.users because users can edit
-- the `email_verified` flag in their own user_metadata.
CREATE OR REPLACE FUNCTION public.verified_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT lower(trim(email)) FROM auth.users
  WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.verified_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verified_email() TO authenticated;

ALTER POLICY "Candidate read own record" ON public.candidates
  USING (email = (SELECT public.verified_email()));

ALTER POLICY "Candidate read own evaluations" ON public.evaluations
  USING (candidate_id IN (
    SELECT c.id FROM public.candidates c WHERE c.email = (SELECT public.verified_email())
  ));

ALTER POLICY "Candidate read own scores" ON public.evaluation_scores
  USING (evaluation_id IN (
    SELECT e.id
    FROM public.evaluations e
    JOIN public.candidates c ON c.id = e.candidate_id
    WHERE c.email = (SELECT public.verified_email())
  ));
