# `PATCH /api/v1/rubrics/:id` — Rubric Criterion Write Endpoint

## Goal
Move rubric criterion edits behind `/api/v1/rubrics/:id` and remove all direct `supabase.from('rubric_criteria')` writes from `src/` (outside tests).

## Auth & Access Control
| Method & Path | Auth Middleware | Required Capability / Role | Notes |
| --- | --- | --- | --- |
| `GET /api/v1/rubrics/:interview_type_id` | None (public) | Public | Unchanged; keeps `Cache-Control: public, max-age=300`. |
| `PATCH /api/v1/rubrics/:id` | `requireAuth` (route-level) | `capabilities.canManageRubrics` (`admin` only) | `candidate` and `interviewer` receive `403`. |

> **Important:** Attach `requireAuth` inline on `PATCH /:id` rather than `rubricRoutes.use('*', requireAuth)` so the public `GET` endpoint stays unauthenticated.

## API Contract

### Request
`PATCH /api/v1/rubrics/:id`
- Path param: `:id` — UUID of the `public.rubric_criteria` row.
- Headers:
  - `Authorization: Bearer <access_token>`
  - `Content-Type: application/json`
- Body (JSON object; at least one updatable field required):
  - `label?: string` — trimmed, non-empty string.
  - `display_order?: number` — non-negative integer (`>= 0`).
  - `scale_descriptions?: Record<'1'|'2'|'3'|'4'|'5', string | { description: string; example?: string | null }>`
    - Must contain **exact** keys `"1"` through `"5"` (reject missing or extra keys with `400`).
    - Each value must be either a non-empty string (legacy format) or an object with a non-empty `description` string and optional `example` string or `null`.

### Responses
| Status | Condition | Body |
| --- | --- | --- |
| `200` | Updated successfully | `{ "criterion": RubricCriterion }` |
| `400` | Invalid UUID, malformed JSON, empty patch body, invalid `label`/`display_order`, or malformed `scale_descriptions` | `{ "error": "..." }` |
| `401` | Missing/invalid auth token | `{ "error": "..." }` |
| `403` | Authenticated non-admin (`!capabilities.canManageRubrics`) | `{ "error": "Forbidden" }` |
| `404` | No matching `rubric_criteria` row returned | `{ "error": "Rubric criterion not found" }` |
| `502` | Upstream Supabase request failed | `{ "error": "Failed to update rubric criterion" }` |
| `500` | Missing env config or unexpected runtime error | `{ "error": "..." }` |

Response headers on success:
- `Cache-Control: private, no-store`
- `Server-Timing: db_update_rubric_criterion`

## Caching Note
`GET /api/v1/rubrics/:interview_type_id` sets `Cache-Control: public, max-age=300`. Edits can take up to 5 minutes to appear for cached public/interviewer reads, while `RubricStudioTab.tsx` updates local state immediately from the `PATCH` response so admins see changes right away.

## Task Breakdown
- [ ] **`functions/api/_shared/queries.ts`:** Add `UpdateRubricCriterionInput` and `updateRubricCriterion` (JSDoc above function, `select` as `[...].join(',')`, `Prefer: return=representation`).
- [ ] **`functions/api/v1/rubric.ts`:** Switch router type to `WorkerHonoEnv`, add `parseScaleDescriptions` and `parseUpdateRubricCriterionBody`, and add `PATCH /:id` with inline `requireAuth` + `capabilities.canManageRubrics`.
- [ ] **`src/components/admin/RubricStudioTab.tsx`:** Remove direct `supabase.from('rubric_criteria')` writes and call `PATCH /api/v1/rubrics/:id` with the caller's Bearer token.
- [ ] **`src/test/api/rubrics-api.test.ts`:** Add unit tests covering:
  - `401` when `Authorization` header is missing
  - `403` for `candidate` and `interviewer`
  - `400` for invalid UUID, invalid JSON, empty patch body, invalid `label`/`display_order`, and malformed `scale_descriptions` (missing key, extra key, empty string, empty `description`, non-string `example`)
  - `404` when no row is updated
  - `200` happy path with both legacy string and `{ description, example }` scale formats
- [ ] **Verification:**
  - `grep -rn "supabase\.from('rubric_criteria')" src/ --exclude-dir=test` returns empty.
  - `yarn verify` passes.
  - Confirm `public.rubric_criteria` RLS allows `admin` `UPDATE` (already asserted in `supabase/tests/rls_security.sql`).