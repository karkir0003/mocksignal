# Network Payload Scoping & Explicit Supabase Projections Spec

**Tracking:** [Issue #56](https://github.com/karkir0003/mocksignal/issues/56) · [PR #59](https://github.com/karkir0003/mocksignal/pull/59) · Milestone: [Security Fixes](https://github.com/karkir0003/mocksignal/milestone/3)

---

## Problem
Several frontend Supabase queries over-fetched data visible in the browser Network Tab:
1. **Wildcard (`*`) and bare `.select()` projections:** `AuthContext`, `AdminDashboardPage`, `PublicScorecardPage`, `GradingFormTab`, and `QuestionBankTab` used `select('*')` or `.select()` on reads and mutations, returning unrequested columns.
2. **Unused nested evaluation fields on `/admin`:** `AdminDashboardPage` fetched `*, evaluation_scores (*), candidates (*)` for the 30 recent evaluations, transferring full `overall_feedback` text and per-axis justifications that `GradingFormTab`'s summary table never renders.
3. **Unscoped rubric fetch on `/r/:token`:** `PublicScorecardPage` loaded `rubric_criteria` across all active interview tracks instead of filtering to the evaluated track.
4. **Unbounded staff history fetch on `/history`:** `CandidateHistoryPage` queried all evaluations and `candidates (id, full_name, email)` for staff with no row limit.

---

## Security Rationale: Controlling Exposed Data

Applying the **principle of least privilege / data minimization** at the query layer prevents unintended data exposure across the browser Network Tab, client state, logs, and browser extensions:

1. **Preventing silent PII & sensitive-field leaks on schema growth:** Wildcard (`select('*')`) and bare `.select()` queries automatically return every newly added column in future migrations (such as internal notes, grader IDs, tokens, or audit metadata) to the browser before the UI even references them. Explicit column lists ensure new columns remain unexposed unless intentionally opted in.
2. **Minimizing blast radius in shared/inspected browser sessions:** On `/admin`, omitting `overall_feedback`, `evaluation_scores`, `candidate_id`, and `candidates.id/created_at` from the recent-sessions feed keeps candidate feedback narratives and detailed scores out of DOM memory, React DevTools, and Network Tab captures unless a user explicitly opens that scorecard.
3. **Preventing bulk directory harvesting via unbounded queries:** Bounding `/history` staff queries to `STAFF_SESSIONS_PAGE_SIZE` (`100`) prevents a single page load from dumping the entire historical candidate directory (`candidates (id, full_name, email)`) and all past sessions in one response.
4. **Minimizing surface area on public routes (`/r/:token`):** Scoping `rubric_criteria` to the evaluated track avoids exposing unrelated internal track configurations on unauthenticated scorecard loads.
5. **Defense-in-depth alongside RLS (not a replacement for it):** Frontend column projections and `.eq()` / `.limit()` filters control what the app requests and holds in memory, but a motivated actor with the public Supabase anon key can still query PostgREST directly. Server-side enforcement remains handled by Postgres RLS and Edge API authorization (tracked separately in [Issue #54](https://github.com/karkir0003/mocksignal/issues/54), [Issue #55](https://github.com/karkir0003/mocksignal/issues/55), and [Issue #57](https://github.com/karkir0003/mocksignal/issues/57), and future per-interviewer ownership in [Issue #11](https://github.com/karkir0003/mocksignal/issues/11)).

---

## Specification & Changes

### 1. Explicit Column Projections Everywhere
- `src/contexts/AuthContext.tsx`: `profiles` selects `id, email, role, created_at`.
- `src/pages/AdminDashboardPage.tsx`:
  - `interview_types`: `id, slug, name, display_order, is_active`
  - `rubric_criteria`: `id, interview_type_id, criterion_key, label, scale_descriptions, display_order, is_active`
  - `questions`: `id, interview_type_id, title, is_active`
  - `evaluations`: `id, public_token, interview_type_name, question_title, hireability, interviewed_at, candidates (full_name, email)` (typed as `AdminPastEvaluation` in `src/types/index.ts`).
- `src/components/admin/GradingFormTab.tsx` & `src/components/admin/QuestionBankTab.tsx`: mutation `.select(...)` calls project only consumed fields (`id`, `id, public_token`, or `id, interview_type_id, title, is_active`).

### 2. Track-Scoped Rubric Criteria on `/r/:token`
- `src/pages/PublicScorecardPage.tsx` resolves the scorecard's track ID via `resolveTrackId(typesList, cardData)` and filters `rubric_criteria` with `.eq('interview_type_id', resolvedTypeId)`.

### 3. Bounded Staff Pagination on `/history`
- `src/pages/CandidateHistoryPage.tsx` bounds staff `evaluations` queries to `STAFF_SESSIONS_PAGE_SIZE` (`100` rows per page via `.limit(staffLimit + 1)`) and exposes a **Load Older Sessions** control when additional rows exist.

---

## Verification & Regression Guards
- Regression assertions in `src/test/admin/grading-validation.test.tsx`, `src/test/scorecard/scorecard-rubrics.test.tsx`, and `src/test/history/candidate-history.test.tsx` enforce no `*` projections, track-scoped `interview_type_id` filtering, and bounded staff limits.
- Verified with `tsc -b`, `vitest run` (15 test files, 75 tests), and `vite build`.
