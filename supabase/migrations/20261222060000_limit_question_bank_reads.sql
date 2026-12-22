-- Stop candidates from reading the question bank through PostgREST (#135).
-- "Read active questions" was open to every signed-in user. Interviewers now read active questions
-- only; admins keep full access through "Admin all questions".

DROP POLICY IF EXISTS "Read active questions" ON public.questions;

DROP POLICY IF EXISTS "Interviewer read active questions" ON public.questions;
CREATE POLICY "Interviewer read active questions" ON public.questions
  FOR SELECT TO authenticated
  USING (is_active = true AND (SELECT public.is_interviewer()));
