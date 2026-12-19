### Spec: `GET /api/v1/history`

#### 1. Purpose & Boundary
Returns past mock interview evaluations where the **signed-in user is the candidate**.
- **In scope:** Self-service candidate history for `CandidateHistoryPage.tsx` (summary metadata, track, verdict, scores, and `public_token` for linking to `/r/:token`).
- **Out of scope:** Evaluations graded by an interviewer or cross-candidate admin lists — those belong on `GET /api/v1/evaluations` (gated by `capabilities.canGrade`).

#### 2. Authentication & Scoping
- **Auth:** Protected by `requireAuth` (`Authorization: Bearer <supabase_access_token>`).
- **Roles:** Any authenticated role (`CANDIDATE`, `INTERVIEWER`, `ADMIN`). An interviewer or admin calling `/api/v1/history` only sees interviews where *they* were the candidate.
- **Identity scoping:** Derived strictly from the verified JWT returned by `requireAuth` (`user.id` / normalized `user.email`). Never accept `?candidate_id=`, `?user_id=`, or `?email=` query parameters.
- **Defense-in-depth:** Forward the caller's Bearer JWT to Supabase PostgREST (matching your `requireAuth` pattern) so RLS stays enforced alongside the Worker's explicit filter.

#### 3. Request
```http
GET /api/v1/history
Authorization: Bearer <supabase_access_token>
```
No request body and no identity query parameters.

#### 4. Response Contract

**Headers:**
- `Cache-Control: private, no-store` (contains user-specific evaluation records; never edge-cache across users).
- `Server-Timing: db_history;dur=<ms>, total;dur=<ms>` (via `wrapTime`).

**`200 OK`:**
```json
{
  "evaluations": [
    {
      "id": "uuid",
      "public_token": "uuid",
      "interview_type_id": "uuid",
      "interview_type_name": "LLD Coding",
      "question_title": "Procurement Form",
      "hireability": "Hire",
      "interviewed_at": "2026-11-29",
      "scores": [
        {
          "criterion_key": "optimality",
          "criterion_label": "Optimality of solution",
          "score": 4
        }
      ]
    }
  ]
}
```
*(Match the exact field subset currently consumed by `CandidateHistoryPage.tsx` — omit `justification` / `overall_feedback` if the history list only renders summaries and stats.)*
- Empty history returns `200 OK` with `{ "evaluations": [] }`.
- Ordered newest first (`interviewed_at desc`, then `created_at desc` as tie-breaker).

**Error Responses:**

| Status | Body | When |
| :--- | :--- | :--- |
| `401` | `{ "error": "Unauthorized" }` | Missing, invalid, or expired Bearer JWT (`requireAuth`) |
| `403` | `{ "error": "Authenticated user email is required" }` | Verified user has no usable email to match candidate records (fail closed) |
| `500` | `{ "error": "Internal server error" }` / `{ "error": "Failed to load interview history" }` | Missing Supabase env config or unexpected runtime/network exception |
| `502` | `{ "error": "Failed to load interview history" }` | Upstream Supabase PostgREST / RPC returns a non-2xx HTTP status |

#### 5. Data Access Strategy
- Match the exact lookup `CandidateHistoryPage.tsx` currently performs (joining `evaluations` → `candidates` filtered on the verified user's email/ID, plus `evaluation_scores` for summary averages/trends).
- Prefer a **single PostgREST embedded select or RPC** so `/api/v1/history` stays 1 DB round trip with no N+1 waterfall.
- Ignore any extra query parameters passed by the client (e.g., `?candidate_id=someone-else` has zero effect on the Supabase query).

#### 6. Files & Test Checklist
- **`functions/api/v1/history.ts`** — New Hono router (`historyRoutes.use('*', requireAuth)` + `GET /`).
- **`functions/api/app.ts`** — Mount `v1.route('/history', historyRoutes)`.
- **`src/pages/CandidateHistoryPage.tsx`** — Replace direct `supabase.from(...)` / `supabase.rpc(...)` call with `fetchApi('/api/v1/history', '/api/v1/history')` sending the Bearer token.
- **`src/test/api/history-api.test.ts`** — Unit tests covering:
  - `401` when unauthenticated / invalid token
  - `403` when verified user lacks email
  - `500` when Supabase env config is missing or network throws
  - `502` when Supabase returns non-2xx
  - `200` with `{ evaluations }`, `Cache-Control: private, no-store`, `Server-Timing: db_history;dur=`
  - Empty result returns `200` with `{ evaluations: [] }`
  - Query params like `?candidate_id=other` or `?email=other@example.com` are ignored (still queries only the authenticated user's email/ID)
- **`src/test/history/candidate-history.test.tsx`** — Update fetch mock to return `{ evaluations: [...] }` from `/api/v1/history` and assert `supabase.from` / `supabase.rpc` are not called.