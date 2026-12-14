# ERD: API Internalization

**Tracking:** [Milestone: API Internalization](https://github.com/karkir0003/mocksignal/milestone/4) · [Issue #60](https://github.com/karkir0003/mocksignal/issues/60) · [Issue #61](https://github.com/karkir0003/mocksignal/issues/61) · Related: [#25](https://github.com/karkir0003/mocksignal/issues/25), [#29](https://github.com/karkir0003/mocksignal/issues/29)–[#31](https://github.com/karkir0003/mocksignal/issues/31), [#54](https://github.com/karkir0003/mocksignal/issues/54)

---

## 1. Problem Statement

The React SPA currently calls Supabase PostgREST directly from the browser (`15` client call sites, plus `1` in `functions/api/send-report.ts`):

- **Schema & query control leak:** Table names, column names, and query parameters appear in the Network Tab. Anyone with the public `SUPABASE_ANON_KEY` can craft arbitrary `/rest/v1/*` requests directly.
- **RLS is the sole gate:** Without an application API layer, any single RLS or grant mistake is immediately exposed—no server-side validation, fail-closed handler, or rate limit sits in front of Postgres.
- **Waterfalls & non-atomic writes:** `/r/:token` makes 3 requests (`get_evaluation_by_token` → `interview_types` → `rubric_criteria`), `AuthContext` fetches `profiles` twice on mount, and grading runs 4 sequential browser writes.

This pain point will get worse as Mocksignal comes with future capabilities, so with the traffic very low and our user base at most 6 users right now, we should invest in hardening the platform to make future development more seamless.

---

## 2. Value Proposition

Routing internal reads/writes through well-defined, versioned Cloudflare Worker endpoints (`/api/v1/*`) gives us:

- **Controlled DB access:** The server—not the browser—decides which tables, columns, filters, and RPCs run.
- **Endpoint-level security in front of RLS:** Fail-closed JWT/role checks, strict input validation, Cloudflare WAF/rate limiting, and the option to lock down direct PostgREST table grants once migrated.
- **Simpler, faster flows & safe versioning:** 1 call for `/r/:token`, 1 call for `GET /api/v1/auth/profile`, atomic evaluation writes, versioned `/api/v1/*` contracts, and a shared core for Milestone 2 external APIs (#29–#31).

---

## 3. Challenges to Value Proposition

- **Migration & test churn:** 16 PostgREST call sites and their Vitest mocks must migrate incrementally.
- **Local dev parity:** `vite.config.ts` dev middleware must invoke the same `functions/api/*.ts` handlers (or `wrangler dev`).
- **Cloudflare Workers limits & pivot triggers:**
  - **10 ms CPU cap (Free):** Network `fetch(...)` wait time is free (these routes use < 1–2 ms CPU), but heavy synchronous compute (e.g., PDF export, transcript parsing for #4) requires upgrading ($5/mo for 30s+ CPU) or offloading.
  - **V8 isolate (non-Node):** No native Express middleware or raw `pg` pools without Hyperdrive. Pivot to an Express/Node service (Fly.io/Railway/Render) if Milestone 2 or complex SQL transactions outgrow HTTP/RPCs.
  - **50 subrequest cap & edge-to-DB hops:** Collapse multi-call reads into single Postgres RPCs, or co-locate in the DB region if latency grows.

---

## 4. High-Level Approach

### Architecture & Security Layers
Use our existing **Cloudflare Workers** setup (`server/index.ts` + `functions/api/*.ts`) as a single same-origin API boundary at zero extra hosting cost.

```mermaid
flowchart LR
    SPA["React SPA (Vite)"] -->|"Same-origin /api/v1/*"| Edge["Cloudflare Edge (run_worker_first, WAF) or Vite Dev"]
    Ext["External Consumers / MCPs (Issues 29-31)"] -->|"Bearer API Key or JWT"| Edge
    Edge -->|"/api/* -> server/index.ts"| Hono["Hono App (functions/api/app.ts)"]
    Hono -->|"Middleware + v1 Routes (Auth, Validation, Query Control)"| SB["Supabase (GoTrue, PostgREST, RLS)"]
    Edge -.->|"Asset-first or env.ASSETS fallback"| Assets["dist Static Assets"]
```

### How Cloudflare Enforces Endpoint Security (Beyond RLS)
1. **In-Worker code (`functions/api/*.ts`):** Verify Bearer JWTs with GoTrue, fail closed on role checks (`requireAuth()` / `requireRole()`), validate inputs strictly, and execute fixed DB queries—never exposing raw query parameters.
2. **At the Cloudflare Edge (in front of the Worker):** Apply **WAF + Rate Limiting** (throttling `/r/:token` scans or `/api/send-report` abuse before hitting the Worker/DB), optional **Turnstile** on public forms, and **Cloudflare Access** for admin/staging gates.
3. **Closing the direct PostgREST backdoor (Phase 4):** Once the SPA no longer calls `/rest/v1/*`, revoke direct `anon`/client table privileges so all traffic must enter through `/api/*`, leaving RLS as defense-in-depth.

### Hosting Decision
| Option | Fit | Lock-in |
| :--- | :--- | :--- |
| **Cloudflare Workers (Chosen)** | Zero extra cost, same-origin, already in `wrangler.json` + `deploy.yml` | **Low** (handlers use standard `Request`/`Response`) |
| **Express / Node (Fly, Railway, Render)** | Pivot target if we need Node libraries, heavy CPU, or raw `pg` | **Very Low** |
| **Supabase Edge Functions / Vercel** | Viable alternatives, but add CORS/proxy hops or CI rewrite | **Low–Medium** |

### Phased Rollout
1. **Phase 1 (`#61`, Low Risk):** `GET /api/v1/auth/profile` + shared `_shared/auth.ts`, replacing 2 `profiles` calls and fixing `AuthContext` double-fetch.
2. **Phase 2 (`#60`):** `GET /api/v1/scorecards/:token` (1 call replacing 3, edge-cacheable).
3. **Phase 3 (`#60`):** `GET /api/v1/history`, `/api/v1/tracks`, `/api/v1/rubrics`, `/api/v1/questions`.
4. **Phase 4 (`#60`, `#30`):** Atomic `POST /api/v1/evaluations`, admin mutations, and revoking direct `anon` PostgREST table grants.

---

## 5. Detailed Design

### 5.1 Module Layout
```text
functions/api/
├── app.ts                 # Hono app (.basePath('/api')), mounts /v1 routes + JSON 404/onError
├── _shared/
│   ├── env.ts             # WorkerApiEnv + getSupabaseConfig(env)
│   └── auth.ts            # requireAuth(request, env) -> { user, profile, capabilities }
├── send-report.ts         # Existing POST /api/send-report (migrates to requireAuth / v1)
└── v1/
    ├── health.ts          # GET /api/v1/health (#63)
    ├── auth/
    │   └── profile.ts     # GET /api/v1/auth/profile (Phase 1, #61)
    ├── scorecards.ts      # GET /api/v1/scorecards/:token (Phase 2)
    └── evaluations.ts     # GET/POST /api/v1/evaluations (Phases 3–4)

server/index.ts            # Dispatches /api/* -> apiApp.fetch(), else env.ASSETS.fetch(request)
vite.config.ts             # Dev middleware invoking apiApp.fetch() locally
```

### 5.2 Phase 1 Flow: `GET /api/v1/auth/profile` (`#61`)

```mermaid
sequenceDiagram
    actor User as Browser (React SPA)
    participant AuthCtx as AuthContext
    participant Hono as Hono API (server/index.ts -> app.ts)
    participant GoTrue as Supabase Auth (/auth/v1/user)
    participant DB as Supabase Postgres (profiles + RLS)

    User->>AuthCtx: App mounts or auth state resolves
    Note over AuthCtx: Deduplicate getSession and INITIAL_SESSION
    AuthCtx->>Hono: GET /api/v1/auth/profile with Bearer JWT
    Hono->>GoTrue: GET /auth/v1/user in requireAuth middleware
    alt Invalid or expired JWT
        GoTrue-->>Hono: 401 Unauthorized
        Hono-->>AuthCtx: 401 Unauthorized
    else Valid JWT
        GoTrue-->>Hono: 200 user id and email
        Hono->>DB: GET /rest/v1/profiles filtered by user id
        alt Profile lookup fails or empty
            DB-->>Hono: Error or empty list
            Hono-->>AuthCtx: 403 or 502 Fail closed
        else Profile found
            DB-->>Hono: 200 profile row
            Hono-->>AuthCtx: 200 user, profile, and capabilities
        end
    end
```

### 5.3 Phase 1 Contract (`GET /api/v1/auth/profile`)
- **Header:** `Authorization: Bearer <supabase_access_token>`
- **Response (`200 OK`):** `{ user: { id, email }, profile: { id, email, role, created_at }, capabilities: { canGrade, canManageQuestions, canManageRubrics } }` (supports `ADMIN > INTERVIEWER > CANDIDATE` from [#25](https://github.com/karkir0003/mocksignal/issues/25)).

### 5.4 PostgREST Call-Site Migration Map (16 Sites)
| Flow | Current Call Site | Target Endpoint | Phase |
| :--- | :--- | :--- | :--- |
| **Auth / Profile** | `AuthContext.tsx` (`L33-37`), `send-report.ts` (`L81-89`) | `GET /api/v1/auth/profile` + `_shared/auth.ts` | Phase 1 (`#61`, `#54`) |
| **Public Scorecard** | `PublicScorecardPage.tsx` (`L165`, `L166-170`, `L182-188`) | `GET /api/v1/scorecards/:token` | Phase 2 (`#60`) |
| **History & Admin Read** | `CandidateHistoryPage.tsx` (`L70-81`), `AdminDashboardPage.tsx` (`L49-78`) | `GET /api/v1/history`, `/api/v1/tracks`, `/api/v1/rubrics`, `/api/v1/questions`, `/api/v1/evaluations` | Phase 3 (`#60`) |
| **Grading & Admin Write** | `GradingFormTab.tsx` (`L251-320`), `QuestionBankTab.tsx` (`L59-100`), `RubricStudioTab.tsx` (`L120-126`) | `POST /api/v1/evaluations`, `/api/v1/questions/:id`, `PATCH /api/v1/rubrics/:id` | Phase 4 (`#60`, `#30`) |
