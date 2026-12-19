# Spec: Questions Write Endpoints (`POST`, `PATCH`, `DELETE /api/v1/questions`)

**Status:** Draft  
**PR Scope:** Worker routes + query helpers + `QuestionBankTab.tsx` wiring + tests

## 1. Goal

Move all question bank mutations behind the Hono Worker API (`/api/v1/questions`) and remove direct `supabase.from('questions')` writes from the frontend.

## 2. Scope & Non-Goals

**In scope**
- `POST /api/v1/questions` — create a new active question.
- `PATCH /api/v1/questions/:id` — update `title`, `interview_type_id`, and/or `is_active`.
- `DELETE /api/v1/questions/:id` — soft-delete a question (`is_active = false`).
- Add query helpers in `functions/api/_shared/queries.ts` (`createQuestion`, `updateQuestion`, `deleteQuestion`).
- Update `QuestionBankTab.tsx` to call the new endpoints.
- Add unit tests in `src/test/api/questions-api.test.ts`.

**Out of scope**
- Hard-deleting rows from `public.questions` (breaks historical evaluation references).
- Adding `?interview_type_id=` filtering to `GET /api/v1/questions`.
- Revoking direct `anon` PostgREST table grants (separate lockdown PR once all `src/` direct calls are gone).

## 3. Auth & Authorization

All three endpoints require `requireAuth` (valid Bearer token + resolved `public.profiles` row).

| Endpoint | Allowed Roles | Gate |
| --- | --- | --- |
| `POST /api/v1/questions` | `admin`, `interviewer` | `capabilities.canGrade` |
| `PATCH /api/v1/questions/:id` | `admin`, `interviewer` | `capabilities.canGrade` |
| `DELETE /api/v1/questions/:id` | `admin` only | `profile.role === 'admin'` |

- Unauthenticated / invalid JWT → `401 Unauthorized`
- Unauthorized role → `403 Forbidden`
- Caller's JWT is forwarded to PostgREST so Postgres RLS enforces defense-in-depth.

## 4. API Contracts

All write responses return `Cache-Control: private, no-store` (matching `GET /api/v1/questions`, so changes reflect immediately on reload).

### 4.1 `POST /api/v1/questions`
Creates a new active question (`is_active = true`).

**Request body**
```json
{
  "interview_type_id": "<uuid>",
  "title": "Rate Limiter"
}
```

**Validation (`400`)**
- Body must be a JSON object.
- `interview_type_id` must be a valid UUID (`isValidUuid`).
- `title` must be a non-empty string after `.trim()`.

**Response (`201 Created`)**
```json
{
  "question": {
    "id": "<uuid>",
    "interview_type_id": "<uuid>",
    "title": "Rate Limiter"
  }
}
```

### 4.2 `PATCH /api/v1/questions/:id`
Partially updates an existing question.

**Path param**
- `:id` must be a valid UUID (`400` otherwise).

**Request body** (at least one field required)
```json
{
  "title": "Distributed Rate Limiter",
  "interview_type_id": "<uuid>",
  "is_active": true
}
```

**Validation (`400`)**
- `:id` must be a valid UUID.
- Body must be a JSON object with at least one valid editable field.
- If provided: `title` non-empty trimmed string; `interview_type_id` valid UUID; `is_active` boolean.

**Responses**
- `200 OK`: `{ "question": { "id", "interview_type_id", "title" } }`
- `404 Not Found`: no matching row updated (PostgREST returns `[]`).

### 4.3 `DELETE /api/v1/questions/:id`
Soft-deletes a question by setting `is_active = false` via PostgREST `PATCH`.

**Why soft-delete:** Historical rows in `public.evaluations` reference `question_id`. Setting `is_active = false` removes the question from `GET /api/v1/questions` without breaking past evaluations or scorecards.

**Responses**
- `200 OK`: `{ "id": "<uuid>", "deleted": true }`
- `400 Bad Request`: invalid `:id` UUID.
- `404 Not Found`: no matching row updated.

## 5. Error Mapping

| Upstream / Condition | HTTP Status | Response Body |
| --- | --- | --- |
| Invalid JSON / validation failure | `400` | `{ "error": "<clear message>" }` |
| Missing/invalid token | `401` | `{ "error": "Unauthorized" }` |
| Role not permitted | `403` | `{ "error": "Forbidden" }` |
| Target question not found (`PATCH`/`DELETE`) | `404` | `{ "error": "Question not found" }` |
| Missing Supabase env config | `500` | `{ "error": "Internal server error" }` |
| Upstream PostgREST failure | `502` | `{ "error": "Failed to ..." }` |

Do not leak raw SQL or PostgREST error payloads to clients.

## 6. Query Helpers (`functions/api/_shared/queries.ts`)

Follow repository conventions (JSDoc comment above each exported function, `select` built as `[...].join(',')`).
- `createQuestion(config, { token, input })` — `POST /rest/v1/questions` with `Prefer: return=representation`
- `updateQuestion(config, { token, id, input })` — `PATCH /rest/v1/questions?id=eq.<id>` with `Prefer: return=representation`
- `deleteQuestion(config, { token, id })` — `PATCH /rest/v1/questions?id=eq.<id>` with `{ is_active: false }` and `Prefer: return=representation`

## 7. Frontend & Database Checks

- Update `src/components/admin/QuestionBankTab.tsx` to call `POST`/`PATCH`/`DELETE /api/v1/questions` with the Bearer token.
- Confirm `grep -rn "supabase\.from('questions')" src/ --exclude-dir=test` returns empty.
- Verify `fetchSupabaseJson` supports merging custom `headers` (for `Prefer: return=representation`).
- Verify Postgres RLS policies on `public.questions` allow `INSERT`/`UPDATE` for the roles permitted by the Worker.

## 8. Verification & Test Plan (`src/test/api/questions-api.test.ts`)

- **`POST /api/v1/questions`:** `401` unauth, `403` candidate, `400` invalid UUID / empty title, `201` for `admin` and `interviewer`.
- **`PATCH /api/v1/questions/:id`:** `403` candidate, `400` invalid `:id` / empty body / wrong field types, `404` when PostgREST returns `[]`, `200` for `admin` and `interviewer`.
- **`DELETE /api/v1/questions/:id`:** `403` candidate and `403` interviewer, `400` invalid `:id`, `404` when PostgREST returns `[]`, `200` for `admin` (asserting PATCH body is `{ is_active: false }`).
- Verify `Cache-Control: private, no-store` and `Server-Timing` headers.
- Run `yarn verify`.