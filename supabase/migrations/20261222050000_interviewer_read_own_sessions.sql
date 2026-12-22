-- Let interviewers read only the sessions they graded (#11): the evaluations, their scores, and those
-- candidates. Read-only: interviewers write through submit_evaluation. Admin and candidate rules are
-- unchanged, so someone who is both an interviewer and a candidate can also read feedback they received.
--
-- Access depends on the current role, so a demoted interviewer loses it immediately.

-- SECURITY DEFINER because the candidate rule on evaluations already reads candidates; a rule on
-- candidates that read evaluations directly would recurse.
CREATE OR REPLACE FUNCTION public.has_graded_candidate(p_candidate_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_interviewer() AND EXISTS (
    SELECT 1 FROM public.evaluations
    WHERE candidate_id = p_candidate_id AND interviewer_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.has_graded_candidate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_graded_candidate(uuid) TO authenticated;

DROP POLICY IF EXISTS "Interviewer read own evaluations" ON public.evaluations;
CREATE POLICY "Interviewer read own evaluations" ON public.evaluations
  FOR SELECT TO authenticated
  USING (interviewer_id = (SELECT auth.uid()) AND (SELECT public.is_interviewer()));

DROP POLICY IF EXISTS "Interviewer read own scores" ON public.evaluation_scores;
CREATE POLICY "Interviewer read own scores" ON public.evaluation_scores
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_interviewer())
    AND evaluation_id IN (
      SELECT e.id FROM public.evaluations e WHERE e.interviewer_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Interviewer read graded candidates" ON public.candidates;
CREATE POLICY "Interviewer read graded candidates" ON public.candidates
  FOR SELECT TO authenticated
  USING (public.has_graded_candidate(id));
