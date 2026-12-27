-- One place to look up what we know about an interviewer (#157). profiles.role still decides what they can do.

DO $$
BEGIN
  IF to_regtype('public.interviewer_status') IS NULL THEN
    CREATE TYPE public.interviewer_status AS ENUM ('pending', 'approved', 'denied', 'revoked');
  END IF;
  -- Where an interviewer came from. Add a value for each new campaign.
  IF to_regtype('public.interviewer_source') IS NULL THEN
    CREATE TYPE public.interviewer_source AS ENUM ('in_app_banner', 'admin_manual');
  END IF;
  IF to_regtype('public.interviewer_seniority') IS NULL THEN
    CREATE TYPE public.interviewer_seniority AS ENUM ('junior', 'mid', 'senior', 'staff_principal', 'engineering_manager');
  END IF;
  IF to_regtype('public.interviewing_experience') IS NULL THEN
    CREATE TYPE public.interviewing_experience AS ENUM ('none', 'informal', 'light', 'regular', 'extensive');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.interviewers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  status              public.interviewer_status NOT NULL DEFAULT 'pending',
  source              public.interviewer_source NOT NULL,
  -- Application answers. Empty when an admin adds someone directly.
  seniority           public.interviewer_seniority,
  experience          public.interviewing_experience,
  tracks              text[] NOT NULL DEFAULT '{}', -- interview_types slugs
  -- Latest decision. The user can read their own record, including the reason.
  reviewed_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  review_reason       text CHECK (char_length(review_reason) <= 500),
  -- Result of the latest decision email
  notification_status text NOT NULL DEFAULT 'none' CHECK (notification_status IN ('none', 'sent', 'failed')),
  notified_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_interviewers_status ON public.interviewers (status);

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_interviewers_updated_at
  BEFORE UPDATE ON public.interviewers
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.interviewers ENABLE ROW LEVEL SECURITY;

-- New tables are open to every API role by default. Signed-in users may only read; writes go through functions.
REVOKE ALL ON public.interviewers FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.interviewers TO authenticated;

DROP POLICY IF EXISTS "Users read own interviewer record" ON public.interviewers;
CREATE POLICY "Users read own interviewer record" ON public.interviewers
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Admin read interviewer records" ON public.interviewers;
CREATE POLICY "Admin read interviewer records" ON public.interviewers
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));
