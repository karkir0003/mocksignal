# Spec: `GET /api/v1/evaluations`

## Purpose
Returns mock interview evaluations across candidates for staff dashboards. Unlike `GET /api/v1/history` (which strictly returns sessions where the signed-in user is the candidate), `GET /api/v1/evaluations` is the staff-facing endpoint for viewing evaluations conducted across candidates.

## Auth & Authorization
- **Authentication:** Requires a valid bearer JWT (`requireAuth` middleware). Returns `401` if missing or invalid.
- **Current (Phase 3 — `ADMIN` only):** Fail closed with `403` unless the authenticated user has the `ADMIN` role. Because `public.evaluations` does not yet have an `interviewer_id` / `created_by` column, all cross-candidate reads are restricted to admins for now.
- **RLS defense-in-depth:** Forward the caller's `{ token }` to PostgREST so Postgres RLS policies remain enforced alongside Worker role checks.

## OUT OF SCOPE
- **Planned (Phase 4 — `INTERVIEWER` support):** Once a nullable `interviewer_id uuid references auth.users(id)` column is added and populated via `POST /api/v1/evaluations`:
  - `ADMIN` continues to see all evaluations.
  - `INTERVIEWER` is permitted and automatically scoped to `interviewer_id = user.id`.
  - `CANDIDATE` (or any other role) remains `403` (candidates must use `GET /api/v1/history`).

## Request
```http
GET /api/v1/evaluations?limit=50
Authorization: Bearer <access_token>
```

### Query Parameters
| Param | Type | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- |
| `limit` | integer | `50` | `1 <= limit <= 100` | Maximum number of evaluations to return. Reject non-integer or out-of-range values with `400`. |

*(Optional future params: `interview_type_id`, `candidate_id`, `hireability`, cursor/offset pagination.)*

## Response

### Headers
- `Cache-Control: private, no-store`
- `Server-Timing: db_evaluations;desc="Staff evaluations query"`

### `200 OK`
```json
{
  "evaluations": [
    {
      "id": "82cd5363-73aa-4738-a4f0-0dd8c3f86473",
      "public_token": "...",
      "candidate_id": "44695c2c-e577-4772-9989-6048051dc893",
      "interview_type_name": "LLD Coding",
      "question_title": "...",
      "hireability": "Hire",
      "interviewed_at": "2026-11-29",
      "created_at": "2026-11-29T18:00:00Z",
      "candidates": {
        "id": "44695c2c-e577-4772-9989-6048051dc893",
        "full_name": "Jerry Chen",
        "email": "jerrychen@gatech.edu"
      },
      "evaluation_scores": [
        {
          "criterion_key": "domain_modeling",
          "criterion_label": "Domain Modeling",
          "score": 4
        }
      ]
    }
  ],
  "has_more": false
}
```
*(Query `limit + 1` rows internally to compute `has_more` without a separate `COUNT(*)` query. Slice to `limit` before returning.)*

### Error Responses
| Status | Condition | Body |
| :--- | :--- | :--- |
| `400` | Invalid `limit` parameter | `{ "error": "Invalid limit parameter" }` |
| `401` | Missing or invalid JWT | `{ "error": "Unauthorized" }` |
| `403` | Authenticated user is not `ADMIN` | `{ "error": "Forbidden" }` |
| `500` | Missing Supabase config or unexpected error | `{ "error": "Failed to load evaluations" }` |
| `502` | Upstream Supabase/PostgREST error | `{ "error": "Failed to load evaluations" }` |

## Backend Implementation Plan
1. **`functions/api/_shared/queries.ts`**
   - Add `getEvaluations(config, { token, limit })` using `URLSearchParams` + `fetchSupabaseJson`.
   - Select:
     ```ts
     [
       'id',
       'public_token',
       'candidate_id',
       'interview_type_name',
       'question_title',
       'hireability',
       'interviewed_at',
       'created_at',
       'candidates(id,full_name,email)',
       'evaluation_scores(criterion_key,criterion_label,score)',
     ].join(',')
     ```
   - `order: 'interviewed_at.desc,created_at.desc'`
   - `limit: String(params.limit + 1)`
   - No SQL migration required for Phase 3 (reuses existing PostgREST FK join `evaluations.candidate_id -> candidates.id` and `evaluation_scores.evaluation_id -> evaluations.id`).
2. **`functions/api/v1/evaluations.ts`**
   - Mount `requireAuth` on `*`.
   - Check role is `ADMIN`; return `403` otherwise.
   - Parse and validate `?limit=`.
   - Call `getEvaluations` wrapped in `wrapTime(c, 'db_evaluations', ...)`.
   - Compute `has_more = rows.length > limit`, slice to `limit`, set `Cache-Control: private, no-store`, return `{ evaluations, has_more }`.
3. **`functions/api/app.ts`**
   - Mount `v1.route('/evaluations', evaluationsRoutes)`.

## Frontend Migration
- Move the old `canGrade` branch out of `CandidateHistoryPage.tsx` (or gate the admin evaluations view) to call `GET /api/v1/evaluations?limit=...`.
- Keep `GET /api/v1/history` exclusively for the candidate self-view.

## Acceptance Criteria / Tests
- [ ] Unauthenticated request returns `401`.
- [ ] Authenticated `CANDIDATE` returns `403` without querying Supabase.
- [ ] Authenticated `INTERVIEWER` returns `403` for now (Phase 3).
- [ ] Authenticated `ADMIN` receives `200` with `evaluations` including `candidates` and `evaluation_scores`, ordered by `interviewed_at DESC, created_at DESC`.
- [ ] `has_more` is `true` when `limit + 1` rows are returned, and response array length is capped at `limit`.
- [ ] Invalid `limit` (e.g., `0`, `-1`, `101`, `abc`) returns `400`.
- [ ] Upstream Supabase error returns `502` without leaking raw database error details.
- [ ] Response includes `Cache-Control: private, no-store` and `Server-Timing: db_evaluations`.