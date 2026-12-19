# Spec: `GET /api/v1/interview-types`

## Purpose
Returns all active interview types for staff-facing tabs in `AdminDashboardPage` (`Grade Interview`, `Question Bank`, and `Rubric Calibration Studio`). Replaces the direct client-side `supabase.from('interview_types')` query.

*(Candidate-facing pages such as `CandidateHistoryPage` and `PublicScorecardPage` do not use this endpoint; they read the denormalized `interview_type_name` column on `evaluations`.)*

## Auth & Authorization
- **Authentication:** Requires a valid bearer JWT (`requireAuth` middleware). Returns `401` if missing or invalid.
- **Authorization:** Requires `capabilities.canGrade` (`admin` or `interviewer`). Returns `403` for `candidate` role.
- **RLS defense-in-depth:** Forwards the caller's `{ token }` to PostgREST.

## Request
```http
GET /api/v1/interview-types
Authorization: Bearer <access_token>
```

No query parameters. Always filters `is_active = eq.true` server-side.

## Response

### Headers
- `Cache-Control: private, max-age=300`
- `Server-Timing: db_interview_types;desc="Active interview types query"`

### `200 OK`
```json
{
  "interview_types": [
    {
      "id": "7eecf9e2-0ce0-4f13-8fd1-67013b0b7355",
      "slug": "lld",
      "name": "LLD Coding",
      "display_order": 2
    }
  ]
}
```
*(Omits `is_active` from the payload since every returned row is active. Ordered by `display_order ASC`.)*

### Error Responses
| Status | Condition | Body |
| :--- | :--- | :--- |
| `401` | Missing or invalid JWT | `{ "error": "Unauthorized" }` |
| `403` | Authenticated user lacks `canGrade` (`candidate`) | `{ "error": "Forbidden" }` |
| `500` | Missing Supabase config or unexpected error | `{ "error": "Failed to load interview types" }` |
| `502` | Upstream Supabase/PostgREST error | `{ "error": "Failed to load interview types" }` |

## Implementation Plan
1. **`functions/api/_shared/queries.ts`**
   - Add `InterviewTypeRow` (`id`, `slug`, `name`, `display_order`) and `getActiveInterviewTypes(config, { token })`.
   - PostgREST params: `select=id,slug,name,display_order`, `is_active=eq.true`, `order=display_order.asc`.
   - No SQL migration required.
2. **`functions/api/v1/interviewTypes.ts`**
   - Mount `requireAuth` on `*`.
   - Guard on `capabilities.canGrade` (`403` otherwise).
   - Wrap `getActiveInterviewTypes` in `wrapTime(c, 'db_interview_types', ...)`.
   - Set `Cache-Control: private, max-age=300` and return `{ interview_types }`.
3. **`functions/api/app.ts`**
   - Mount `v1.route('/interview-types', interviewTypesRoutes)`.
4. **`src/pages/AdminDashboardPage.tsx`**
   - Replace the `supabase.from('interview_types')...` query inside `Promise.all` with `fetchActiveInterviewTypes()`.
   - Update `InterviewType` in `src/types/index.ts` if `is_active` is currently required (`is_active?: boolean`).

## Acceptance Criteria / Tests
- [ ] Unauthenticated request returns `401`.
- [ ] Authenticated `candidate` returns `403` without querying Supabase.
- [ ] Authenticated `admin` and `interviewer` receive `200` with `{ interview_types }` ordered by `display_order ASC`, omitting `is_active`.
- [ ] Response includes `Cache-Control: private, max-age=300` and `Server-Timing: db_interview_types`.
- [ ] Upstream Supabase error returns `502`; thrown exception returns `500`.
- [ ] `src/test/admin/grading-validation.test.tsx` mocks `/api/v1/interview-types` and drops the direct `supabase.from('interview_types')` mock.