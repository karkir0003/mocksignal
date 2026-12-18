-- Add nullable interviewer ownership to evaluations. This ensures
-- that a candidate can view historical feedback even for interviewers that 
-- used to be on MockSignal but dropped off
ALTER TABLE public.evaluations
  ADD COLUMN IF NOT EXISTS interviewer_id uuid
  REFERENCES public.profiles(id)
  ON DELETE SET NULL;

-- Index for supporting querying evaluations by interviewer_id. 
-- Useful for /api/v1/evaluations endpoints
CREATE INDEX IF NOT EXISTS idx_evaluations_interviewer_id
  ON public.evaluations (interviewer_id);