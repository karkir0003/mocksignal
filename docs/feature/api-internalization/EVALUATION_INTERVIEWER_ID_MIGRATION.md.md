# Spec: Evaluation Ownership & Atomic Submission Migration (Phase 4)

**Status:** Draft  
**PR Scope:** Split across focused sub-PRs (see Section 7 — Task Breakdown)

## 1. Goal

Prepare the Postgres schema and transactional write path for `POST /api/v1/evaluations` so that:

1. Every newly submitted evaluation is attributed to the interviewer who created it (`interviewer_id`). This paves the way for introducing the `interviewer` role in a later initiative.
2. Submitting an evaluation executes atomically in a single Postgres transaction instead of 4 sequential client-side HTTP inserts from `GradingFormTab.tsx`.

## 2. Scope & Non-Goals

**In scope**
- Add nullable `interviewer_id` column (and index) on `public.evaluations`.
- Backfill seeded test evaluations with `interviewer@mocksignal.local` (and plan a one-time prod backfill with your user's `profiles.id`).
- Add a single Postgres RPC function to handle the candidate upsert, optional question creation, evaluation insert, and bulk `evaluation_scores` insert transactionally (fast follow-up migration).
- Keep all existing data and current client-side flows intact.

**Out of scope (handled in follow-up PRs)**
- `POST /api/v1/evaluations` Worker endpoint.
- Scoping `GET /api/v1/evaluations` to `interviewer_id = user.id` for the `interviewer` role.
- Updating `GradingFormTab.tsx` to remove direct `supabase.from(...)` inserts.
- Revoking direct `anon` PostgREST table grants.
- Rubric versioning / historical anchor preservation (deferred — see Section 3.3).

## 3. Schema Changes

### 3.1 `public.evaluations.interviewer_id`
- Add nullable `interviewer_id uuid references public.profiles(id) on delete set null`.
  - **Why `public.profiles(id)` instead of `auth.users(id)`:** Allows clean PostgREST embedded joins (e.g. `profiles(id, email)`) without exposing the `auth` schema.
  - **Why nullable:** Existing historical evaluations have no recorded author and local/CI environments may not have your prod user. Keeps the migration additive and safe across all environments.
  - **Why `on delete set null`:** Deleting a user account should not cascade-delete historical candidate evaluation records.
- Add a B-tree index on `public.evaluations (interviewer_id)` to support interviewer-scoped `GET /api/v1/evaluations` queries.

### 3.2 Backfill Strategy (Existing Evaluations)
- **Seed data (`supabase/seed.sql`):** Look up `interviewer@mocksignal.local` by email from `public.profiles` and assign its `id` to seeded evaluations (avoiding hardcoded UUIDs).
- **Production:** Run a one-time SQL update after the migration lands to assign existing `public.evaluations` rows to your `profiles.id`.
- *(Optional follow-up)* Once backfilled and `POST /api/v1/evaluations` always sets `interviewer_id`, consider adding a `NOT NULL` constraint in a separate migration.

### 3.3 Deferred: Historical Rubric Preservation
- Not included in this migration. We'll defer this until we add seamless editing of rubric items (at which point append-only versioning with a nullable `rubric_criterion_id` FK on `evaluation_scores` is cleaner than snapshotting `scale_descriptions jsonb` on every row).

## 4. Atomic RPC Function Design

Replace the 4 sequential writes currently executed in `GradingFormTab.