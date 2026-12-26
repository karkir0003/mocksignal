# Spec: Interviewer Role (Server Layer First)

**Issues:** [#23](https://github.com/karkir0003/mocksignal/issues/23) (this spec), #24, #25, #11, and role-change/audit parts of #26  
**Status:** Ready for PR 1

## 1. Purpose
Introduce an `interviewer` role that can grade and view its own conducted sessions without admin privileges.

* **Part 1 (this spec):** Database schema, RLS policies, RPCs, and Worker enforcement.
* **Part 2 (later spec):** Self-serve interviewer requests and `/history` vs. `/evaluations` UI views.
* **Non-goals for Part 1:**
  * User directory or role-management UI
  * Admin triage UI for custom questions
  * Question-guidance metadata fields (requires its own issue)
  * Changing who can become an admin (stays manual SQL)

## 2. Current State & Gaps
* **Role & RLS:** `profiles_role_check` still limits `profiles.role` to `admin` and `candidate`; interviewer read policies on `evaluations`, `evaluation_scores`, `candidates`, and scoped `questions` are missing.
* **Submit & API:** `questions.ts` gates `POST`/`PATCH`/`DELETE` on `canManageQuestions` and `rubric.ts` gates `PATCH /api/v1/rubrics/:id` on `canManageRubrics`. `submit_evaluation` still has the `ON CONFLICT (interview_type_id, title)` vs. `idx_questions_track_title_ci` case-sensitivity bug.
* **Reports & role changes:** `POST /reports` needs caller-scoped lookup for non-admins; `profiles` needs `UPDATE` revoked from `authenticated` behind `set_user_role`.

## 3. Role Model & Permissions
* **Hierarchy:** `admin > interviewer > candidate` (single column on `profiles.role`). Being a candidate is non-exclusive; received feedback is matched by normalized email across roles.
* **Capabilities:**
  * Interviewers get `canGrade`.
  * `canManageQuestions`, `canManageRubrics`, and `canManageRoles` stay admin-only.
* **Demotion:** Immediate revocation via live profile load + RLS. Historical attribution and candidate feedback remain intact; re-promotion restores access.
* **Legacy rows:** Evaluations with `interviewer_id IS NULL` are visible only to admins and the candidate they belong to.

## 4. Data Model
* **`profiles`:** Update `profiles_role_check` to allow `admin`, `interviewer`, `candidate`. Keep `handle_new_user` defaulting to `candidate`.
* **Identity matching:** Normalize email lookups via `lower(trim(email))` across candidate deduplication, self-grading checks, and `GET /history`.
* **RLS helpers & policies (read-only for interviewers):**
  * `public.is_interviewer()` (`SECURITY DEFINER`, `STABLE`).
  * `public.has_graded_candidate(p_candidate_id uuid)` (`SECURITY DEFINER`, avoids RLS recursion).
  * Interviewers can read only their own `evaluations`, corresponding `evaluation_scores`, graded `candidates`, and `is_active = true` `questions`.
* **`questions`:**
  * Add `created_by uuid NULL REFERENCES profiles(id) ON DELETE SET NULL` defaulting to `auth.uid()`, so it records the creator of every new question. Existing active questions are assigned to the sole production admin once, by hand, after the migration deploys.
  * Custom prompts stay `is_active = false` so they never pollute the active bank dropdown.
  * UI copy must explicitly state: *"Saved for this session; not added to the shared bank."*
* **`evaluations`:** No schema change (`question_id`, `interviewer_id`, `question_title`, and `interview_type_name` already exist).
* **`evaluation_scores`:** No schema change. Scorecards intentionally show the live rubric wording, so admin edits in Rubric Studio appear on past scorecards too. Scores and justifications are stored per evaluation and never change.
* **`role_change_audit`:** Append-only audit table (`id`, `target_user_id`, `actor_id`, `old_role`, `new_role`, `reason`, `created_at`) with no FKs on user IDs so history survives account deletion. Admin-only `SELECT`; written only by `set_user_role`.

## 5. RPCs
### 5.1 `submit_evaluation`
* Runs in a single transaction; `evaluations` and `evaluation_scores` are always new rows.
* **Email & candidate handling:**
  * Match existing candidates using `lower(trim(email))`.
  * Do not mutate `full_name` on an existing candidate row for interviewers (only admins can update it).
  * Reject self-grading (`lower(trim(candidate_email)) = lower(trim(caller_email))`) for **interviewers only**; allow admins through for smoke/dry-run testing.
* **Question resolution (track + `lower(trim(title))`):**
  * Use explicit normalized title/conflict handling (avoid untargeted `ON CONFLICT DO NOTHING` swallowing unrelated errors).
  * Matches an **active** row: raise `PT409` before any writes. The Worker returns `409` and the form says *"This question already exists in the question bank. Please select it from the dropdown."* Entered feedback is kept and the question list is refreshed.
  * Matches an **inactive** row: link to it silently, snapshot that row's title into `question_title`, and **never** flip `is_active = true`.
  * No match + interviewer: insert `is_active = false`, `created_by = auth.uid()`.
  * No match + admin: `is_active = p_save_question_to_bank`, `created_by = auth.uid()`.
  * Interviewer passing `p_save_question_to_bank = true`: raise `42501`.

### 5.2 `set_user_role(p_user_id uuid, p_role text, p_reason text)`
* `SECURITY DEFINER`; execute revoked from `PUBLIC` and `anon`, granted to `authenticated`.
* Caller must be admin (`42501`); `p_role` must be `candidate` or `interviewer` (`22023`); missing target raises `PT404`; admin target raises `42501`; promoting a user without a verified email raises `42501`.
* No-op returns without an audit row; otherwise updates `profiles.role` and inserts into `role_change_audit`.
* Revoke `UPDATE` on `profiles` from `authenticated` in the same migration so the audit trail cannot be bypassed.

## 6. API
* **`GET /api/v1/auth/profile`:** Add `canManageRoles` (admin only).
* **`GET /api/v1/evaluations`:** Gate on `canGrade`; keep explicit `interviewer_id` filter for interviewers so received candidate feedback never leaks here.
* **`POST /api/v1/evaluations`:** Map `PT409` to `409` (question already in the bank); enforce `save_question_to_bank` admin gate (`403`) and interviewer-only self-grading check.
* **`POST /api/v1/reports`:** Scope non-admin lookups to `interviewer_id = caller` (`404` otherwise).
* **`POST /api/v1/questions`:** Case-insensitive `409` lookup for admin bank reactivation.
* **`PATCH /api/v1/users/:id/role`:** New admin-only endpoint (`private, no-store`, caller token forwarded, `200`/`400`/`401`/`403`/`404`/`502`).

## 7. Rollout (One PR Each, Migrations First)
1. (#123) `submit_evaluation` duplicate-title fix + regression tests.
2. (#124) `questions.created_by`, soft-create rules, save-to-bank hidden from interviewers, and UX copy (*"Saved for this session; not added to the shared bank."*).
3. (#24, #11) Role `CHECK`, RLS helpers/policies, `dev-users.sql` interviewer seed, and `rls_security.sql`.
4. (#25) Worker capability & report-scoping alignment.
5. (#125) `role_change_audit`, `set_user_role`, `PATCH /api/v1/users/:id/role`, and `profiles` `UPDATE` revoke.
6. (#126) UI alignment (hide Question Bank for interviewers, fix role badge/redirect).

*Hold real user promotions until PRs 1–6 are live and #55 email verification is resolved.*

## 8. Test Plan
* **`supabase/tests/rls_security.sql` and `submit_evaluation.sql`:** Two interviewers (isolation), dual candidate+interviewer (no recursion), demotion revokes reads, direct table writes blocked, direct `profiles.role` update blocked, `set_user_role` guards/audit/no-op, `submit_evaluation` active-duplicate/archived/interviewer-self-grade matrix.
* **Worker (Vitest):** Custom question (`201` vs. `403`), cross-interviewer report (`404`), `PATCH /users/:id/role` status codes, `canManageRoles` across roles.
* **Manual:** Run `yarn dev:local` as `interviewer@mocksignal.local`, grade with bank and custom prompts, send report (simulated), demote, and verify access is revoked.

## 9. Resolved Decisions
* **Rubric wording:** Live, not snapshotted. Replaces the deferred versioning idea in `EVALUATION_INTERVIEWER_ID_MIGRATION.md.md` section 3.3.
* **Duplicate questions:** Graders are told to select the existing question; only inactive matches link silently.
* **Self-grading:** Blocked for interviewers only; admins exempt for testing.
* **Candidate names:** Immutable on existing candidate rows for interviewers (no scorecard-editing flow planned); admin-only updates.