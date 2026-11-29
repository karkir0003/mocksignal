drop extension if exists "pg_net";

drop policy "Staff all candidates" on "public"."candidates";

drop policy "Staff all evaluation_scores" on "public"."evaluation_scores";

drop policy "Staff all evaluations" on "public"."evaluations";

drop policy "Staff all questions" on "public"."questions";

revoke delete on table "public"."candidates" from "anon";

revoke insert on table "public"."candidates" from "anon";

revoke select on table "public"."candidates" from "anon";

revoke update on table "public"."candidates" from "anon";

revoke delete on table "public"."candidates" from "service_role";

revoke insert on table "public"."candidates" from "service_role";

revoke select on table "public"."candidates" from "service_role";

revoke update on table "public"."candidates" from "service_role";

revoke delete on table "public"."evaluation_scores" from "anon";

revoke insert on table "public"."evaluation_scores" from "anon";

revoke select on table "public"."evaluation_scores" from "anon";

revoke update on table "public"."evaluation_scores" from "anon";

revoke delete on table "public"."evaluation_scores" from "service_role";

revoke insert on table "public"."evaluation_scores" from "service_role";

revoke select on table "public"."evaluation_scores" from "service_role";

revoke update on table "public"."evaluation_scores" from "service_role";

revoke delete on table "public"."evaluations" from "anon";

revoke insert on table "public"."evaluations" from "anon";

revoke select on table "public"."evaluations" from "anon";

revoke update on table "public"."evaluations" from "anon";

revoke delete on table "public"."evaluations" from "service_role";

revoke insert on table "public"."evaluations" from "service_role";

revoke select on table "public"."evaluations" from "service_role";

revoke update on table "public"."evaluations" from "service_role";

revoke delete on table "public"."interview_types" from "anon";

revoke insert on table "public"."interview_types" from "anon";

revoke update on table "public"."interview_types" from "anon";

revoke delete on table "public"."interview_types" from "authenticated";

revoke insert on table "public"."interview_types" from "authenticated";

revoke update on table "public"."interview_types" from "authenticated";

revoke delete on table "public"."interview_types" from "service_role";

revoke insert on table "public"."interview_types" from "service_role";

revoke select on table "public"."interview_types" from "service_role";

revoke update on table "public"."interview_types" from "service_role";

revoke delete on table "public"."profiles" from "anon";

revoke insert on table "public"."profiles" from "anon";

revoke update on table "public"."profiles" from "anon";

revoke delete on table "public"."profiles" from "authenticated";

revoke insert on table "public"."profiles" from "authenticated";

revoke delete on table "public"."profiles" from "service_role";

revoke insert on table "public"."profiles" from "service_role";

revoke select on table "public"."profiles" from "service_role";

revoke update on table "public"."profiles" from "service_role";

revoke delete on table "public"."questions" from "anon";

revoke insert on table "public"."questions" from "anon";

revoke update on table "public"."questions" from "anon";

revoke delete on table "public"."questions" from "service_role";

revoke insert on table "public"."questions" from "service_role";

revoke select on table "public"."questions" from "service_role";

revoke update on table "public"."questions" from "service_role";

revoke delete on table "public"."rubric_criteria" from "anon";

revoke insert on table "public"."rubric_criteria" from "anon";

revoke update on table "public"."rubric_criteria" from "anon";

revoke delete on table "public"."rubric_criteria" from "authenticated";

revoke insert on table "public"."rubric_criteria" from "authenticated";

revoke update on table "public"."rubric_criteria" from "authenticated";

revoke delete on table "public"."rubric_criteria" from "service_role";

revoke insert on table "public"."rubric_criteria" from "service_role";

revoke select on table "public"."rubric_criteria" from "service_role";

revoke update on table "public"."rubric_criteria" from "service_role";

alter table "public"."profiles" drop constraint "profiles_role_check";

drop function if exists "public"."is_staff"();

alter table "public"."profiles" add constraint "profiles_role_check" CHECK ((role = ANY (ARRAY['admin'::text, 'candidate'::text]))) not valid;

alter table "public"."profiles" validate constraint "profiles_role_check";

set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, email, role)
  values (new.id, lower(trim(new.email)), 'candidate')
  on conflict (id) do nothing;
  return new;
end;
$function$
;


  create policy "Admin all candidates"
  on "public"."candidates"
  as permissive
  for all
  to authenticated
using (public.is_admin())
with check (public.is_admin());



  create policy "Admin all evaluation_scores"
  on "public"."evaluation_scores"
  as permissive
  for all
  to authenticated
using (public.is_admin())
with check (public.is_admin());



  create policy "Admin all evaluations"
  on "public"."evaluations"
  as permissive
  for all
  to authenticated
using (public.is_admin())
with check (public.is_admin());



  create policy "Admin all questions"
  on "public"."questions"
  as permissive
  for all
  to authenticated
using (public.is_admin())
with check (public.is_admin());



