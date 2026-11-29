-- Migration: 20261129183125_grant_rubric_criteria_permissions.sql
-- Description:
-- Re-grants SELECT, INSERT, UPDATE, DELETE privileges on public.rubric_criteria to the authenticated role.
-- In migration 20261128233834_remote_schema.sql, table-level grants on rubric_criteria were revoked from authenticated,
-- which blocked admins from updating rubric verbiage via Rubric Studio even with RLS policies in place.
-- With this grant, RLS policy "Admin all rubric_criteria" (using public.is_admin()) correctly governs access.

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rubric_criteria TO authenticated;
GRANT SELECT ON public.rubric_criteria TO anon;
