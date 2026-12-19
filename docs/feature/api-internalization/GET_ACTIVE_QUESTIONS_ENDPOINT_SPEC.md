# Spec: `GET /api/v1/questions`

## Purpose
Returns all active questions for staff-facing tabs in `AdminDashboardPage` (`Grade Interview`, `Question Bank`, and the Question Bank tab count badge). Replaces the direct client-side `supabase.from('questions')` query.

*(Candidate-facing pages such as `CandidateHistoryPage` and `PublicScorecardPage` do not use this endpoint; they read the denormalized `question_title` column on `evaluations`.)*

## Auth & Authorization
- **Authentication:** Requires a valid bearer JWT (`requireAuth` middleware). Returns `401` if missing or invalid.
- **Authorization:** Requires `capabilities.canGrade` (`admin` or `interviewer`). Returns `403` for `candidate` role.
- **RLS defense-in-depth:** Forwards the caller's `{ token }` to PostgREST.

## Request
```http
GET /api/v1/questions
Authorization: Bearer <access_token>
```

No query parameters for this iteration. Always filters `is_active = eq.true` server-side.
*(Optional future enhancement: add `?interview_type_id=<uuid>` if the question bank grows large enough to need per-track fetching.)*

## Response

### Headers
- `Cache-Control: private, no-store` *(ensures newly added/edited questions appear immediately on refresh)*
- `Server-Timing: db_questions;desc="Active questions query"`

### `200 OK`
```json
{
  "questions": [
    {
      "id": "q-1",
      "interview_type_id": "type-1",
      "title": "Design a Rate Limiter"
    },
    {
      "id": "q-2",
      "interview_type_id": "type-1",
      "title": "LRU Cache"
    }
  ]
}
```
*(Omits `is_active` from the payload since every returned row is active. Ordered by `title ASC`.)*

### Error Responses
| Status | Condition | Body |
| :--- | :--- | :--- |
| `401` | Missing or invalid JWT | `{ "error": "Unauthorized" }` |
| `403` | Authenticated user lacks `canGrade` (`candidate`) | `{ "error": "Forbidden" }` |
| `500` | Missing Supabase config or unexpected error | `{ "error": "Failed to load questions" }` |
| `502` | Upstream Supabase/PostgREST error | `{ "error": "Failed to load questions" }` |

## Implementation Details
1. **`functions/api/_shared/queries.ts`**
   - `QuestionRow` interface: `id`, `interview_type_id`, `title`.
   - `getActiveQuestions(config, { token })` using `URLSearchParams` with `select: ['id', 'interview_type_id', 'title'].join(',')`, `is_active: 'eq.true'`, `order: 'title.asc'`.
   - No SQL migration required.
2. **`functions/api/v1/questions.ts`**
   - Mount `requireAuth` on `*`.
   - Guard on `capabilities.canGrade` (`403` otherwise).
   - Wrap `getActiveQuestions` in `wrapTime(c, 'db_questions', ...)`.
   - Set `Cache-Control: private, no-store` and return `{ questions }`.
3. **`functions/api/app.ts`**
   - Mount `v1.route('/questions', questionsRoutes)`.
4. **`src/pages/AdminDashboardPage.tsx` & `src/types/index.ts`**
   - Replace the `supabase.from('questions')...` query inside `Promise.all` with `fetchActiveQuestions()`.
   - Make `is_active?: boolean` optional on `Question`.

## Acceptance Criteria / Tests
- [ ] Unauthenticated request returns `401`.
- [ ] Authenticated `candidate` returns `403` without querying Supabase.
- [ ] Authenticated `admin` and `interviewer` receive `200` with `{ questions }` ordered by `title ASC`, omitting `is_active`.
- [ ] Response includes `Cache-Control: private, no-store` and `Server-Timing: db_questions`.
- [ ] Upstream Supabase error returns `502`; thrown exception returns `500`.
- [ ] `src/test/admin/grading-validation.test.tsx` mocks `/api/v1/questions` and removes the direct `supabase.from('questions')` mock.