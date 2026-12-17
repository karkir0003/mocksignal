drop policy if exists "Read active rubric_criteria" on public.rubric_criteria;

create policy "Read all rubric_criteria"
  on public.rubric_criteria
  for select
  to anon, authenticated
  using (true);