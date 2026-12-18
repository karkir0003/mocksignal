-- Revoke unused direct `anon` PostgREST table grants now that frontend reads/writes
-- go through /api/v1/* endpoints.
--
-- Intentionally KEPT for public Worker endpoints that query Supabase with the anon key:
--   - SELECT on public.rubric_criteria   (GET /api/v1/rubrics/:interview_type_id)
--   - EXECUTE on public.get_evaluation_by_token(uuid)  (GET /api/v1/scorecards/:token)

REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.interview_types FROM anon;
REVOKE ALL ON TABLE public.questions FROM anon;
REVOKE ALL ON TABLE public.candidates FROM anon;
REVOKE ALL ON TABLE public.evaluations FROM anon;
REVOKE ALL ON TABLE public.evaluation_scores FROM anon;
