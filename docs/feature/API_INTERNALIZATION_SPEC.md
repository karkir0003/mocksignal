# ERD: API Internalization & Hosting Architecture

**Tracking:** [Milestone: API Internalization](https://github.com/karkir0003/mocksignal/milestone/4) · [Issue #60](https://github.com/karkir0003/mocksignal/issues/60) · [Issue #61](https://github.com/karkir0003/mocksignal/issues/61) · Related: [#25](https://github.com/karkir0003/mocksignal/issues/25), [#29](https://github.com/karkir0003/mocksignal/issues/29), [#30](https://github.com/karkir0003/mocksignal/issues/30), [#31](https://github.com/karkir0003/mocksignal/issues/31), [#54](https://github.com/karkir0003/mocksignal/issues/54)

---

## 1. Problem Statement

Today, MockSignal's React SPA communicates directly with Supabase PostgREST (`/rest/v1/<table>` and `/rest/v1/rpc/<fn>`) across **15 client call sites** (plus 1 direct `fetch` in `functions/api/send-report.ts`). While PostgREST parameterizes queries against classic SQL injection, direct browser-to-database access creates four structural problems:

1. **Database internals leak in the Network Tab:** Table names (`profiles`, `rubric_criteria`, `interview_types`, `questions`, `evaluations`), column names, and query filters are exposed in every browser request.
2. **PostgreSQL RLS is the sole line of defense:** Any actor with the public `SUPABASE_ANON_KEY` from the JS bundle can bypass the UI and craft arbitrary `/rest/v1/*` queries. Any single RLS or grant mistake (e.g., `questions` readable by `anon`, or fail-open role checks) has no API gateway or server-side controller behind it.
3. **Chatty request waterfalls & duplicate fetches:** Loading `/r/:token` takes **3 requests** (`get_evaluation_by_token` → `interview_types` → `rubric_criteria`), and `AuthContext` fires **2 duplicate `profiles` requests** on mount (`getSession()` + `onAuthStateChange`).
4. **Non-atomic multi-table writes & duplicated domain logic:** Submitting a grade in `GradingFormTab.tsx` performs 4 sequential browser writes (`candidates` → `questions` → `evaluations` → `evaluation_scores`), risking partial/orphaned data on failure and duplicating business logic that Milestone 2 external APIs (#29, #30) will also need.

---

## 2. Value Proposition

Moving internal data access behind well-defined `/api/*` endpoints yields five concrete wins:

1. **Encapsulated DB schema:** The SPA interacts with domain contracts (`/api/me`, `/api/scorecards/:token`, `/api/evaluations`), hiding underlying tables, joins, and migrations.
2. **Defense-in-depth:** Server-side input validation, fail-closed auth/role checks, and rate limiting sit in front of Postgres RLS—and direct `anon` PostgREST table grants can eventually be revoked.
3. **Fewer round trips & edge caching:** Multi-step reads collapse into single responses (e.g., 3 scorecard calls → 1 `GET /api/scorecards/:token` call), and static/public track rubrics can be cached at the edge.
4. **Atomic writes & shared domain core:** Evaluation submission becomes a single server-coordinated operation shared by both the MockSignal UI and upcoming Milestone 2 external APIs/MCPs (#29–#31).
5. **Zero vendor lock-in:** Writing endpoints against Web Standard `Request`/`Response` keeps deployment portable across Cloudflare Workers, Supabase Edge Functions, Node containers, or Vercel.

---

## 3. Challenges to Value Proposition

1. **Migration & testing surface across 16 call sites:** All existing `supabase.from(...)` callers and their Vitest mocks (`scorecard-rubrics.test.tsx`, `candidate-history.test.tsx`, `grading-validation.test.tsx`, `utm-tracking.test.tsx`) must migrate incrementally without regressions.
2. **Local development parity:** Today `vite.config.ts` duplicates `/api/send-report` in custom dev middleware; adding more `/api/*` routes risks drift between local Vite dev (`yarn dev:local`) and production unless dev routes import the exact same portable API handler.
3. **Runtime constraints & latency:**
   - **Cloudflare Workers CPU vs. wall-clock latency:** The Workers Free plan limits requests to **10 ms of CPU execution time** (not 10 ms of wall-clock/network latency). Time spent awaiting `fetch(...)` to Supabase or Resend does not count toward CPU time—only JS execution (JSON parsing, validation, formatting), which is typically under 1–2 ms for these routes. However, **geographic hop latency** still applies: if an edge POP is far from the Supabase Postgres region, sequential `fetch` calls add wall-clock latency, making single-call RPC aggregation (`GET /api/scorecards/:token`) important. Heavy CPU work (e.g., PDF generation) would require upgrading ($5/mo for 30s+ CPU) or offloading.
   - **Alternative hosts** (Express on Fly.io/Railway/Render, Supabase Edge Functions, Vercel) introduce either cross-origin CORS/proxy hops or a second deployment + staging-preview pipeline alongside `wrangler.json`.
4. **Auth token forwarding & RLS preservation:** If the API layer switches blindly to a `service_role` key, a bug in an API handler could bypass RLS entirely; endpoints should forward the caller's Bearer JWT to Supabase (preserving RLS) and use `service_role` only where strictly required.

---

## 4. High-Level Approach

### Architectural Shift
Place a **lightweight, Web-Standard API layer (`/api/*`)** in front of Supabase using MockSignal's existing `functions/api/*.ts` + `server/index.ts` setup on **Cloudflare Workers** (same-origin, already wired in `deploy.yml` and `deploy-staging.yml`), without introducing an extra framework or separate Express server unless we outgrow it.

```mermaid
flowchart LR
    SPA["React SPA (Vite)"] -->|"Same-origin /api/*"| Entry["server/index.ts and Vite dev"]
    Ext["External Consumers / MCPs (Issues 29-31)"] -->|"Bearer API Key or JWT"| Entry
    Entry -->|"Web Standard Request/Response"| Handlers["functions/api/*.ts Handlers"]
    Handlers -->|"Shared Auth Helper (Issues 61, 54)"| SB["Supabase (GoTrue, PostgREST, RLS)"]
    Entry -.->|"Static SPA fallback"| Assets["dist Static Assets"]
```

### Hosting Options Evaluation ("Are we stuck with Cloudflare? Why not Express?")
**No.** Only `env.ASSETS.fetch(request)` in `server/index.ts` is Cloudflare-specific; `functions/api/send-report.ts` already uses standard `Request`/`Response` and `fetch`.

| Hosting Option | Where Endpoints Live | Pros | Trade-offs | Lock-in |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Workers (Chosen)** | `server/index.ts` + `functions/api/*.ts` | Already deployed (`wrangler.json`, `deploy.yml`, Cloudflare Access staging); same-origin (no CORS); zero extra infra, cost, or framework. | V8 isolate (10 ms CPU cap on Free plan, though `fetch` I/O wait is free; no raw Node `pg` without Hyperdrive); local Vite dev must invoke the same handlers. | **Low** (handlers use standard `Request`/`Response`) |
| **Express / Dedicated Node Server** | Fly.io / Railway / Render / Cloud Run | Familiar Express routing + full Node.js ecosystem + direct `pg` pooler transactions. | Cannot run natively on Cloudflare Workers; requires hosting/securing a separate server (or migrating static `./dist` off Cloudflare) and rebuilding staging previews. | **Very Low** |
| **Supabase Edge Functions** | `supabase/functions/*` (Deno) | Co-located with Postgres/Auth (`[edge_runtime]` in `config.toml`); zero extra vendor. | Cross-origin (`supabase.co/functions/v1/*`) unless proxied; Deno runtime quirks; separate preview deploy flow. | **Low–Medium** |
| **Vercel / Meta-Framework** | Vercel Functions (`/api/*`) | Native Node/Edge serverless functions alongside frontend. | Replaces `wrangler.json`, `deploy.yml`, and Cloudflare Access previews. | **Low–Medium** |

### Decision: Cloudflare Workers (`functions/api/*.ts` + `server/index.ts`)

**Why Cloudflare Workers today:**
- **Single place & zero extra cost:** The SPA (`./dist`) and API (`/api/*`) already deploy together via `wrangler.json`, `deploy.yml`, and `deploy-staging.yml` (including Cloudflare Access preview gating) on the Workers Free plan.
- **Same-origin simplicity:** Frontend `/api/*` calls avoid CORS setup and extra proxy hops.
- **Workload fit:** MockSignal's routes (`GET /api/me`, `GET /api/scorecards/:token`, `POST /api/send-report`) are lightweight, I/O-bound reads/forwards (< 1–2 ms CPU time).

**Known limitations & pivot triggers:**
If we hit any of the following thresholds, we will pivot away from the Workers Free runtime:
1. **CPU ceiling (10 ms CPU / invocation on Free):** Heavy synchronous compute (e.g., server-side PDF scorecard exports or large transcript processing for #4) cannot fit in 10 ms CPU. *Pivot:* Upgrade to Workers Paid ($5/mo for 30s+ CPU) or offload heavy jobs to a Node service/queue.
2. **V8 isolate / non-Node runtime:** Standard Express middleware, native Node binaries, and direct `pg` connection pools don't run natively without Hyperdrive or shims. *Pivot:* Wrap our standard `Request`/`Response` handlers inside an Express/Node service (Fly.io, Railway, Render, or Cloud Run) if Milestone 2 (#29–#31) or complex SQL transactions require full Node/ORM tooling.
3. **Subrequest cap (50 subrequests on Free) & edge-to-DB geographic hops:** Chaining many sequential Supabase HTTP calls from a distant edge POP adds wall-clock latency. *Pivot:* Collapse reads into single Postgres RPCs, or move the API into the same region as Supabase (Supabase Edge Functions or a same-region Node container).
4. **Local dev parity:** `vite.config.ts` dev middleware must invoke the exact same `functions/api/*.ts` handlers (or run via `wrangler dev`) so local behavior never drifts from production.

### Phased Rollout
1. **Phase 1 — Auth & Profile (`#61`, Lowest Risk):** Introduce `GET /api/me` + shared `requireAuth()`, replacing the 2 `profiles` PostgREST calls and fixing `AuthContext` duplicate mount fetches.
2. **Phase 2 — Public Scorecard Read (`#60`):** Introduce `GET /api/scorecards/:token`, collapsing the 3-request scorecard waterfall into 1 edge-cacheable call.
3. **Phase 3 — Authenticated Reads:** Introduce `GET /api/history` and reference endpoints (`GET /api/tracks`, `/api/rubrics`, `/api/questions`).
4. **Phase 4 — Transactional Writes & Lockdown:** Introduce `POST /api/evaluations` (atomic RPC/transaction), question/rubric mutations, and revoke direct `anon` PostgREST table access.

---

## 5. Detailed Design

### 5.1 Minimal Module Layout (Zero Extra Framework)
Keep using MockSignal's existing `functions/api/` + `server/index.ts` pattern—plain TypeScript functions taking `(request, env)` and returning a standard `Response`:

```text
functions/api/
├── _shared/
│   └── auth.ts               # requireAuth(request, env) -> { user, profile, capabilities }
├── me.ts                     # GET /api/me (Phase 1, #61)
├── send-report.ts            # POST /api/send-report (uses shared requireAuth)
├── scorecards.ts             # GET /api/scorecards/:token (Phase 2)
└── evaluations.ts            # GET/POST /api/evaluations (Phases 3–4, shared with #29/#30)

server/index.ts               # Dispatches /api/* routes to functions/api/*, else env.ASSETS.fetch(request)
vite.config.ts                # Dev middleware invoking the exact same handlers locally
```

*(If we ever migrate to Express on Node later, each handler can be wrapped in a 5-line Express adapter without rewriting business logic.)*

### 5.2 Phase 1 Request Flow: `GET /api/me` & Shared Auth (`#61`)

```mermaid
sequenceDiagram
    actor User as Browser (React SPA)
    participant AuthCtx as AuthContext
    participant Worker as Cloudflare Worker (/api/me)
    participant GoTrue as Supabase Auth (/auth/v1/user)
    participant DB as Supabase Postgres (profiles + RLS)

    User->>AuthCtx: App mounts or auth state resolves
    Note over AuthCtx: Deduplicate getSession and INITIAL_SESSION
    AuthCtx->>Worker: GET /api/me with Bearer JWT
    Worker->>GoTrue: GET /auth/v1/user to verify JWT
    alt Invalid or expired JWT
        GoTrue-->>Worker: 401 Unauthorized
        Worker-->>AuthCtx: 401 Unauthorized
    else Valid JWT
        GoTrue-->>Worker: 200 user id and email
        Worker->>DB: GET /rest/v1/profiles filtered by user id
        alt Profile lookup fails or empty
            DB-->>Worker: Error or empty list
            Worker-->>AuthCtx: 403 or 500 Fail closed
        else Profile found
            DB-->>Worker: 200 profile row
            Worker-->>AuthCtx: 200 user, profile, and capabilities
        end
    end
```

### 5.3 Phase 1 API Contract (`GET /api/me`)
- **Headers:** `Authorization: Bearer <supabase_access_token>`
- **Response (`200 OK`):**
  ```json
  {
    "user": { "id": "uuid", "email": "user@example.com" },
    "profile": {
      "id": "uuid",
      "email": "user@example.com",
      "role": "admin",
      "created_at": "2026-11-13T00:00:00Z"
    },
    "capabilities": {
      "canGrade": true,
      "canManageQuestions": true,
      "canManageRubrics": true
    }
  }
  ```
- **Role Tiering Compatibility (`#25`):** Centralizing `capabilities` on the server ensures `ADMIN > INTERVIEWER > CANDIDATE` rules are computed in one place (used by `GET /api/me`, `POST /api/send-report`, and future `/api/*` handlers).

### 5.4 Complete PostgREST Call-Site Migration Map (16 Call Sites)

| Flow | Current PostgREST Call Site | Target API Endpoint | Phase |
| :--- | :--- | :--- | :--- |
| **Auth / Profile** | `src/contexts/AuthContext.tsx` (`L33-37`: `profiles`) | `GET /api/me` | Phase 1 (`#61`) |
| **Auth / Profile** | `functions/api/send-report.ts` (`L81-89`: `profiles`) | Shared `requireAuth()` middleware | Phase 1 (`#61`, `#54`) |
| **Public Scorecard** | `src/pages/PublicScorecardPage.tsx` (`L165`, `L166-170`, `L182-188`: `get_evaluation_by_token`, `interview_types`, `rubric_criteria`) | `GET /api/scorecards/:token` | Phase 2 (`#60`) |
| **History** | `src/pages/CandidateHistoryPage.tsx` (`L70-81`: `evaluations`) | `GET /api/history` | Phase 3 (`#60`) |
| **Admin Load** | `src/pages/AdminDashboardPage.tsx` (`L49-78`: `interview_types`, `rubric_criteria`, `questions`, `evaluations`) | `GET /api/tracks`, `/api/rubrics`, `/api/questions`, `/api/evaluations` | Phase 3 (`#60`) |
| **Grading Write** | `src/components/admin/GradingFormTab.tsx` (`L251-320`: `candidates`, `questions`, `evaluations`, `evaluation_scores`) | `POST /api/evaluations` (atomic transaction) | Phase 4 (`#60`, `#30`) |
| **Question Bank** | `src/components/admin/QuestionBankTab.tsx` (`L59-100`: `questions` insert/delete/archive) | `POST / DELETE /api/questions/:id` | Phase 4 (`#60`) |
| **Rubric Studio** | `src/components/admin/RubricStudioTab.tsx` (`L120-126`: `rubric_criteria` update) | `PATCH /api/rubrics/:id` | Phase 4 (`#60`) |
