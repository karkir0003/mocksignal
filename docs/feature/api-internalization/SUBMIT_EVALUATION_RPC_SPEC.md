# Spec: `submit_evaluation` Atomic Postgres RPC

**Status:** Draft  
**Parent Issue:** [karkir0003/mocksignal#95](https://github.com/karkir0003/mocksignal/issues/95) — *feat(db): add `interviewer_id` to `evaluations` and atomic submit RPC*  
**Sub-Issue:** [karkir0003/mocksignal#102](https://github.com/karkir0003/mocksignal/issues/102) — *Atomic Submit RPC*  
**Companion Docs:**
- [EVALUATION_INTERVIEWER_ID_MIGRATION.md.md](./EVALUATION_INTERVIEWER_ID_MIGRATION.md.md)
- [EVALUATIONS_ENDPOINT_SPEC.md](./EVALUATIONS_ENDPOINT_SPEC.md)

---

## 1. Goal

Create a single, atomic PostgreSQL RPC function — `public.submit_evaluation(...)` — that backs `POST /api/v1/evaluations` by replacing the 4 sequential client-side writes currently in [`src/components/admin/GradingFormTab.tsx`](../../../src/components/admin/GradingFormTab.tsx) with a single transaction:

1. Upsert `public.candidates` by normalized email.
2. Validate an existing question **or** optionally insert a custom question into `public.questions`.
3. Insert `public.evaluations` attributed to `interviewer_id = auth.uid()`.
4. Bulk insert `public.evaluation_scores`.

If **any** step or validation fails, PostgreSQL rolls back the entire transaction so no orphaned candidates, questions, evaluations, or partial scores remain.

---

## 2. Current State & Prerequisites

Completed sub-issues under #95:
- **#100 (Closed):** [`20261218185157_add_interviewer_id.sql`](../../../supabase/migrations/20261218185157_add_interviewer_id.sql) added nullable `interviewer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL` and `idx_evaluations_interviewer_id`.
- **#101 (Closed):** [`20261218213217_backfill_evaluations_interviewer_id.sql`](../../../supabase/migrations/20261218213217_backfill_evaluations_interviewer_id.sql) backfilled existing rows where `interviewer_id IS NULL` when a single non-`.local` admin profile exists. [`supabase/dev-users.sql`](../../../supabase/dev-users.sql) populates `interviewer_id` for local seeded evaluations.

> [!IMPORTANT]
> **Schema drift discovered in [`20261128233834_remote_schema.sql`](../../../supabase/migrations/20261128233834_remote_schema.sql):**
> 1. `profiles_role_check` currently only permits `('admin', 'candidate')` — `'interviewer'` was removed.
> 2. `public.is_staff()` was **dropped**; only `public.is_admin()` currently exists.
> 3. RLS policies on `candidates`, `questions`, `evaluations`, and `evaluation_scores` are `"Admin all ..."` using `public.is_admin()`.
> 4. `service_role` grants were revoked on those tables.
>
> Because of (1) and (2), `submit_evaluation` should **not** depend on the dropped `is_staff()` function. Instead, it should query `public.profiles.role IN ('admin', 'interviewer')` directly inside the RPC (or re-introduce `public.is_staff()` with that check). That works immediately for `'admin'` today and is forward-compatible when `'interviewer'` is re-enabled in a separate migration.

---

## 3. Scope & Non-Goals

**In scope (#102):**
- Forward migration `supabase/migrations/<timestamp>_create_submit_evaluation_rpc.sql` creating `public.submit_evaluation`.
- Strict authorization (`authenticated` only; caller's `public.profiles.role` must be `'admin'` or `'interviewer'`).
- Full input validation and transactional rollback guarantees.
- Database security & rollback tests in `supabase/tests/rls_security.sql` (or a dedicated `supabase/tests/submit_evaluation_rpc.sql` wired into CI).
- TypeScript RPC signature update in `src/types/database.ts`.

**Out of scope (follow-up PRs):**
- `POST /api/v1/evaluations` Hono Worker route and Zod/manual request validation.
- Updating `GradingFormTab.tsx` to call `POST /api/v1/evaluations` instead of direct `supabase.from(...)` writes.
- Re-enabling `'interviewer'` in `profiles_role_check` and scoping `GET /api/v1/evaluations` to `interviewer_id = user.id`.
- Snapshotting `scale_descriptions` on `evaluation_scores` (deferred per `EVALUATION_INTERVIEWER_ID_MIGRATION.md.md` §3.3).

---

## 4. Security & Permissioning Model

### Why `SECURITY DEFINER` (with strict internal checks)

| Option | Pros | Cons |
| :--- | :--- | :--- |
| `SECURITY INVOKER` | Automatically inherits table RLS. | Requires granting `interviewer` broad `INSERT`/`UPDATE` RLS policies on `candidates`, `questions`, `evaluations`, and `evaluation_scores` once that role is enabled, violating least privilege. |
| **`SECURITY DEFINER` (Recommended)** | Single auditable write gate; callers never need direct table write privileges to grade; `service_role` bypass is not required. | Must explicitly enforce `SET search_path = public`, `auth.uid()`, role check, and `REVOKE`/`GRANT` carefully. |

### Required Guardrails
1. **`SET search_path = public`** on the function definition to prevent search-path hijacking.
2. **Derive `interviewer_id` strictly from `auth.uid()`** — never accept `interviewer_id` as a function parameter (prevents attribution spoofing).
3. **Fail closed on unauthenticated calls:**
   ```sql
   v_caller_id := auth.uid();
   IF v_caller_id IS NULL THEN
     RAISE EXCEPTION 'Authentication required'
       USING ERRCODE = '42501'; -- insufficient_privilege
   END IF;
   ```
4. **Fail closed on unauthorized roles:**
   ```sql
   SELECT role INTO v_caller_role
   FROM public.profiles
   WHERE id = v_caller_id;

   IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'interviewer') THEN
     RAISE EXCEPTION 'Forbidden: only interviewers and admins can submit evaluations'
       USING ERRCODE = '42501'; -- insufficient_privilege
   END IF;
   ```
5. **Explicit execute privileges:**
   ```sql
   REVOKE ALL ON FUNCTION public.submit_evaluation(
     text, text, uuid, uuid, text, boolean, text, text, date, jsonb
   ) FROM PUBLIC, anon;

   GRANT EXECUTE ON FUNCTION public.submit_evaluation(
     text, text, uuid, uuid, text, boolean, text, text, date, jsonb
   ) TO authenticated;
   ```

> [!NOTE]
> PostgREST maps `ERRCODE = '42501'` to HTTP `403` (or `401` when unauthenticated), and validation errors (`ERRCODE = '22023'` / `invalid_parameter_value`) to HTTP `400`. The future Worker endpoint will translate these cleanly without leaking internal SQL details.

---

## 5. RPC Signature & Contract

### Function Signature

```sql
CREATE OR REPLACE FUNCTION public.submit_evaluation(
  p_candidate_email       text,
  p_candidate_name        text,
  p_interview_type_id     uuid,
  p_question_id           uuid,     -- nullable; mutually exclusive with creating a new question
  p_question_title        text,     -- required when p_question_id IS NULL; ignored when p_question_id IS NOT NULL
  p_save_question_to_bank boolean,  -- only used when p_question_id IS NULL
  p_hireability           text,
  p_overall_feedback      text,
  p_interviewed_at        date,     -- nullable; defaults to current_date
  p_scores                jsonb     -- array of { criterion_key, score, justification }
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
```

### Parameter Semantics & Validation

| Parameter | Rules | Error Code |
| :--- | :--- | :--- |
| `p_candidate_email` | Normalized with `lower(trim(...))`. Must be non-empty and match basic email shape (`~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'`). Matches `candidates` CHECK constraint. | `22023` |
| `p_candidate_name` | Trimmed. Must be non-empty. | `22023` |
| `p_interview_type_id` | Must exist in `public.interview_types` with `is_active = true`. Its DB `name` is snapshotted into `evaluations.interview_type_name` (never trusted from client). | `22023` |
| `p_question_id` / `p_question_title` | **If `p_question_id IS NOT NULL`:** must exist in `public.questions` with `interview_type_id = p_interview_type_id`; `evaluations.question_title` is taken from `questions.title`.<br>**If `p_question_id IS NULL`:** `trim(p_question_title)` must be non-empty. | `22023` |
| `p_save_question_to_bank` | Coalesced to `false`. Ignored when `p_question_id IS NOT NULL`. | — |
| `p_hireability` | Must be one of `'No Hire'`, `'Partial Hire'`, `'Hire'`, `'Strong Hire'`. | `22023` |
| `p_overall_feedback` | Trimmed. Must be non-empty. | `22023` |
| `p_interviewed_at` | Defaults to `current_date` when `NULL`. | — |
| `p_scores` | Must be a non-empty JSON array (`jsonb_typeof = 'array'`). Each item must have: non-empty `criterion_key`, integer `score` in `1..5`, optional `justification` (trimmed, defaults to `''`). No duplicate `criterion_key` values. **Must exactly match the active `rubric_criteria` for `p_interview_type_id`** (see §6.4). | `22023` |

### Return Payload (`jsonb`)

```json
{
  "evaluation_id": "82cd5363-73aa-4738-a4f0-0dd8c3f86473",
  "public_token": "b6d9d1f4-3f6a-4f3c-9c7e-2f4b8e6a1c09",
  "candidate_id": "44695c2c-e577-4772-9989-6048051dc893",
  "question_id": "19a7c2e1-8b4d-4e92-a311-9d2f5e7c8a10",
  "question_created": true
}
```

- `evaluation_id`: Primary key of the inserted `public.evaluations` row (needed by `POST /api/v1/reports` to dispatch the feedback email).
- `public_token`: Shareable scorecard token for `/r/{public_token}`.
- `candidate_id`: Upserted `public.candidates.id`.
- `question_id`: Selected, reused, or newly inserted `public.questions.id` (or `null` if custom question was not saved to the bank).
- `question_created`: `true` only when a **new** row was inserted into `public.questions`.

---

## 6. Transactional Execution Flow

All 4 writes execute sequentially inside the single PL/pgSQL transaction after auth and scalar input validation pass:

```mermaid
flowchart TD
    A[Auth check: auth.uid & profiles.role] --> B[Validate inputs & lookup active interview_type]
    B --> C[Validate p_scores against active rubric_criteria]
    C --> D["1. Upsert public.candidates (ON CONFLICT email)"]
    D --> E{p_question_id provided?}
    E -- Yes --> F[Verify question belongs to interview_type_id; use DB title]
    E -- No --> G{p_save_question_to_bank?}
    G -- No --> H[question_id = NULL, question_created = false]
    G -- Yes --> I["2. Insert question (ON CONFLICT DO NOTHING)"]
    I --> J[If conflict: select existing id, question_created = false]
    F --> K["3. Insert public.evaluations (interviewer_id = auth.uid)"]
    H --> K
    J --> K
    K --> L["4. Bulk insert public.evaluation_scores from DB-verified criteria"]
    L --> M[Return JSON summary]
```

### 6.1 Step 1 — Upsert Candidate
```sql
INSERT INTO public.candidates (email, full_name)
VALUES (v_candidate_email, v_candidate_name)
ON CONFLICT (email) DO UPDATE
  SET full_name = EXCLUDED.full_name
RETURNING id INTO v_candidate_id;
```

### 6.2 Step 2 — Resolve or Insert Question (Idempotent)
`public.questions` has `UNIQUE (interview_type_id, title)`. Handling conflicts inside the RPC fixes a subtle bug in the current frontend (which silently drops `question_id = NULL` on conflict):

- **Existing question (`p_question_id IS NOT NULL`):**
  ```sql
  SELECT id, title
  INTO v_question_id, v_question_title
  FROM public.questions
  WHERE id = p_question_id
    AND interview_type_id = p_interview_type_id;

  IF v_question_id IS NULL THEN
    RAISE EXCEPTION 'Question not found for the selected interview type'
      USING ERRCODE = '22023';
  END IF;
  v_question_created := false;
  ```
- **Custom question with `p_save_question_to_bank = true`:**
  ```sql
  v_question_title := trim(p_question_title);

  INSERT INTO public.questions (interview_type_id, title, is_active)
  VALUES (p_interview_type_id, v_question_title, true)
  ON CONFLICT (interview_type_id, title) DO NOTHING
  RETURNING id INTO v_question_id;

  IF v_question_id IS NOT NULL THEN
    v_question_created := true;
  ELSE
    SELECT id INTO v_question_id
    FROM public.questions
    WHERE interview_type_id = p_interview_type_id
      AND title = v_question_title;
    v_question_created := false;
  END IF;
  ```
- **Custom question with `p_save_question_to_bank = false`:**
  `v_question_id := NULL`, `v_question_title := trim(p_question_title)`, `v_question_created := false`.

### 6.3 Step 3 — Insert Evaluation
```sql
INSERT INTO public.evaluations (
  candidate_id,
  interviewer_id,
  interview_type_id,
  question_id,
  interview_type_name,
  question_title,
  hireability,
  overall_feedback,
  interviewed_at
) VALUES (
  v_candidate_id,
  v_caller_id,
  p_interview_type_id,
  v_question_id,
  v_interview_type_name,
  v_question_title,
  p_hireability,
  v_overall_feedback,
  COALESCE(p_interviewed_at, current_date)
)
RETURNING id, public_token
INTO v_evaluation_id, v_public_token;
```

### 6.4 Step 4 — Validate & Bulk Insert `evaluation_scores`
Validating `p_scores` against active `public.rubric_criteria` for `p_interview_type_id` provides two major guarantees:
1. **Completeness & integrity:** Prevents submitting missing criteria, unknown keys, or out-of-range scores.
2. **Server-derived labels & ordering:** `criterion_label` and `display_order` come straight from `public.rubric_criteria` rather than trusting client-supplied strings.

Checks before inserting:
- `active_count > 0` (the track has an active rubric).
- `submitted_count = active_count` and `distinct_submitted_count = submitted_count` (no missing or duplicate keys).
- Every submitted `criterion_key` joins to an active `rubric_criteria` row for `p_interview_type_id`.
- Every `score` is an integer between `1` and `5`.

Bulk insert via `jsonb_to_recordset(p_scores)` joined to `public.rubric_criteria`:
```sql
INSERT INTO public.evaluation_scores (
  evaluation_id,
  criterion_key,
  criterion_label,
  score,
  justification,
  display_order
)
SELECT
  v_evaluation_id,
  rc.criterion_key,
  rc.label,
  (s.score)::smallint,
  trim(COALESCE(s.justification, '')),
  rc.display_order
FROM jsonb_to_recordset(p_scores) AS s(
  criterion_key text,
  score int,
  justification text
)
JOIN public.rubric_criteria rc
  ON rc.interview_type_id = p_interview_type_id
 AND rc.criterion_key = s.criterion_key
 AND rc.is_active = true;
```

---

## 7. Integration Preview (`POST /api/v1/evaluations` — Follow-Up)

Once this RPC lands, the Worker endpoint (`functions/api/v1/evaluations.ts`) stays thin and consistent with existing routes:
- `requireAuth` validates the JWT and loads `profile`.
- Reject non-staff (`profile.role !== 'admin' && profile.role !== 'interviewer'`) with `403`.
- Validate the JSON request body shape before calling Supabase.
- Call `fetchSupabaseJson(config, '/rest/v1/rpc/submit_evaluation', { method: 'POST', token, body: { ... } })` wrapped in `wrapTime(c, 'db_submit_evaluation', ...)`.
- Return `201 Created` with the RPC result and `Cache-Control: private, no-store`.
- Email dispatch (`POST /api/v1/reports`) stays decoupled from the DB transaction so a transient Resend outage never rolls back a saved evaluation.

---

## 8. Verification & Test Plan

Add automated assertions in [`supabase/tests/rls_security.sql`](../../../supabase/tests/rls_security.sql) (executed in CI via `psql -v ON_ERROR_STOP=1`):

1. **Unauthenticated (`anon`) rejected:** Executing `public.submit_evaluation(...)` as `anon` fails with permission denied (`42501`).
2. **Candidate rejected:** Executing as `candidate` raises `42501` and creates zero rows in `candidates`, `questions`, `evaluations`, or `evaluation_scores`.
3. **Admin happy path (new custom question):** Succeeds; returns `evaluation_id`, `public_token`, `candidate_id`, `question_id`, and `question_created = true`. Created evaluation has `interviewer_id = v_admin_id`, and all active `rubric_criteria` scores are persisted with DB `label` / `display_order`.
4. **Idempotent custom question:** Submitting again with the same `title` and `p_save_question_to_bank = true` reuses the existing `question_id` and returns `question_created = false`.
5. **Custom question not saved to bank:** `p_question_id = NULL`, `p_save_question_to_bank = false` sets `evaluations.question_id = NULL`, `question_created = false`.
6. **Existing question mismatch rejected:** Passing a `question_id` from a different `interview_type_id` raises `22023`.
7. **Atomic rollback:** Submitting a **brand-new** candidate email and **brand-new** custom question title alongside an invalid score (e.g., `score = 6` or a missing criterion) raises an exception; verify afterward that **no** row exists for that email in `candidates`, **no** row exists for that title in `questions`, and **no** row exists in `evaluations` or `evaluation_scores`.
8. **Cleanup:** Run test mutations inside a rolled-back subtransaction block (e.g., `BEGIN ... RAISE EXCEPTION '__rollback__' EXCEPTION WHEN OTHERS ...`) or delete created test rows at the end so repeated local runs remain clean.

### Pre-Flight Verification
- `supabase db reset` (locally, verifies clean replay + `rls_security.sql` + `data_quality.sql`).
- `yarn typecheck && yarn test && yarn build` (after updating `src/types/database.ts`).

---

## 9. Decisions & Scope Boundaries

1. **Candidate upsert on email conflict (Confirmed):** `email` is the source of truth. On conflict, update `candidates.full_name` to the newly submitted non-empty name (matching current [GradingFormTab.tsx](../../../src/components/admin/GradingFormTab.tsx#L330-L340) behavior). Multiple candidates may share a full name as long as their emails differ.
2. **Strict rubric completeness check (Confirmed):** Reject submissions where `p_scores` does not exactly match all active `public.rubric_criteria` rows for `p_interview_type_id`. Every active rubric item must be scored `1..5` with no missing, duplicate, or unknown keys.
3. **Role constraint scope (Default: keep narrow):** Leave `profiles_role_check` as `('admin', 'candidate')` in #102 and keep the RPC's internal check as `role IN ('admin', 'interviewer')`. Re-enabling the `'interviewer'` role across the DB (updating `profiles_role_check`, restoring `public.is_staff()`, and updating `dev-users.sql`/RLS policies) belongs in its own PR so #102 stays focused and doesn't expand scope prematurely.
