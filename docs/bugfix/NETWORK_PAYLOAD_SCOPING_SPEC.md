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
- Regression assertions in `src/test/grading-validation.test.tsx`, `src/test/scorecard-rubrics.test.tsx`, and `src/test/candidate-history.test.tsx` enforce no `*` projections, track-scoped `interview_type_id` filtering, and bounded staff limits.
- Verified with `tsc -b`, `vitest run` (15 test files, 75 tests), and `vite build`.
