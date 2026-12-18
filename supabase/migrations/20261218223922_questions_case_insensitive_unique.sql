-- Enforce case-insensitive uniqueness on question titles per interview track.
CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_track_title_ci
  ON public.questions (interview_type_id, lower(trim(title)));
