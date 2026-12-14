# API Internalization & Hosting Architecture Spec

**Tracking:** [Milestone: API Internalization](https://github.com/karkir0003/mocksignal/milestone/4) · [Issue #60](https://github.com/karkir0003/mocksignal/issues/60) · [Issue #61](https://github.com/karkir0003/mocksignal/issues/61) · Related: [#25](https://github.com/karkir0003/mocksignal/issues/25), [#29](https://github.com/karkir0003/mocksignal/issues/29), [#30](https://github.com/karkir0003/mocksignal/issues/30), [#31](https://github.com/karkir0003/mocksignal/issues/31)

---

## 1. Purpose
MockSignal's React SPA currently queries Supabase PostgREST directly from the browser (`16` call sites across `src/` and `functions/api/send-report.ts`), exposing database table/column names in the Network Tab and leaving PostgreSQL RLS as the sole enforcement layer.

This spec evaluates **where MockSignal's `/api/*` endpoints should live** (and whether we are locked into Cloudflare), defines a **portable handler architecture**, and outlines **Phase 1: Auth & Profile (`GET /api/me`)**.

---

## 2. Are We Stuck with Cloudflare? (Hosting Options Compared)

**No.** Existing API code (`functions/api/send-report.ts`) uses **Web Standard `Request` / `Response` and `fetch`** rather than Cloudflare-only database or storage bindings. The only Cloudflare-specific line in `server/index.ts` is `env.ASSETS.fetch(request)` for serving `./dist`.

| Option | Where Endpoints Live | Pros | Cons / Trade-offs | Lock-in Risk |
| :--- | :--- | :--- | :--- | :--- |
| **1. Cloudflare Workers (Current)** | `server/index.ts` + `functions/api/*` (or a thin router like Hono) | Already wired in `wrangler.json`, `.github/workflows/deploy.yml`, and `deploy-staging.yml` (with Cloudflare Access); **same-origin** as SPA (no CORS preflight); edge-cached public reads; generous free tier. | V8 isolate runtime (no native Node.js TCP/FS modules; DB access goes via Supabase HTTP/Hyperdrive rather than raw `pg` unless configured); local dev currently mirrors `/api/*` in `vite.config.ts` or runs `wrangler dev`. | **Low** if handlers use Web Standard `Request`/`Response` (or Hono) instead of Cloudflare-specific APIs. |
| **2. Supabase Edge Functions** | `supabase/functions/*` (Deno) | Co-located with Supabase Auth & Postgres; `supabase/config.toml` already configures `[edge_runtime]`; zero extra vendor beyond Supabase. | Different origin (`<ref>.supabase.co/functions/v1/*`) unless proxied through the Worker (adds CORS or proxy hop); Deno runtime quirks with some npm packages; separate staging/preview lifecycle from Cloudflare previews. | **Low–Medium** (Deno standard `Deno.serve` + `Request`/`Response`). |
| **3. Dedicated Node/TS Backend** | Fly.io, Railway, Render, or Cloud Run (e.g., Hono on Node or Fastify) | Full Node.js ecosystem; direct `pg` / pooler connections (true multi-table SQL transactions without RPC boilerplate); zero edge-runtime limits. | Extra service to deploy, monitor, and secure; cross-origin CORS (unless fronted by Cloudflare); cold starts or baseline monthly container cost; staging preview automation must be rebuilt. | **Very Low** (standard Node container). |
| **4. Serverless Meta-Framework / Vercel** | Vercel Functions (`/api/*`) or migrating SPA to React Router v7 / Next.js | Mature Node/Edge `/api/*` DX with zero custom `server/index.ts` wiring. | Requires migrating away from `wrangler.json`, `deploy.yml`, and Cloudflare Access staging previews (`deploy-staging.yml`). | **Low–Medium** (Vercel/framework conventions). |

### Recommendation: Start on Cloudflare Workers with a Portable Core
Keep deployment on **Cloudflare Workers** today (zero new infra, same-origin `/api/*`, existing CI + Cloudflare Access staging previews), **but structure the code so moving to Node, Deno/Supabase Edge Functions, or Vercel later is a one-file adapter swap**:

1. **Web-Standard Request/Response boundary:** Write route handlers against standard `Request` / `Response` (or a multi-runtime router like **Hono**, which runs unchanged on Cloudflare Workers, Node.js, Deno/Supabase Edge Functions, Bun, and Vercel).
2. **Isolate runtime config (`AppEnv`):** Pass `env` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `RESEND_API_KEY`, etc.) into a plain `createApp(env)` factory instead of reading Cloudflare-specific globals inside business logic.
3. **Keep `server/index.ts` thin:** `server/index.ts` only delegates `/api/*` to the portable router and falls back to `env.ASSETS.fetch(request)` for SPA assets.
4. **Shared dev middleware:** Point `vite.config.ts` dev middleware (or `wrangler dev`) at the same portable `/api/*` handler instead of duplicating logic like `vite.config.ts` currently does for `/api/send-report`.

---

## 3. Phase 1 Starting Point: Auth & Profile (`#61`)

Auth & Profile has the fewest call sites (`2` total) and lowest migration risk, while establishing the shared auth middleware needed by every future endpoint (`#54`, `#60`, and Milestone 2 `#29`–`#31`).

### Call Sites Replaced
1. `src/contexts/AuthContext.tsx` (`L33-37`): `supabase.from('profiles').select(...)` (also fixes duplicate fetch on mount from `getSession()` + `onAuthStateChange` `INITIAL_SESSION`).
2. `functions/api/send-report.ts` (`L81-89`): inline `fetch` to `/rest/v1/profiles`.

### Proposed Contract: `GET /api/me`
- **Auth:** `Authorization: Bearer <supabase_access_token>`
- **Server Verification:**
  1. Verify token with Supabase Auth (`/auth/v1/user`).
  2. Fetch user's `profiles` row (`id, email, role, created_at`) server-side; **fail closed** (`401`/`403`/`500`) if missing or lookup fails.
- **Response (`200 OK`):**
  ```json
  {
    "user": { "id": "uuid", "email": "user@example.com" },
    "profile": { "id": "uuid", "email": "user@example.com", "role": "admin", "created_at": "..." },
    "capabilities": {
      "canGrade": true,
      "canManageQuestions": true,
      "canManageRubrics": true
    }
  }
  ```
  *(Supports upcoming `interviewer` role tiering `ADMIN > INTERVIEWER > CANDIDATE` from [#25](https://github.com/karkir0003/mocksignal/issues/25).)*

---

## 4. Planned Follow-Up Phases (Milestone 4)
1. **Phase 1 (Low risk):** `GET /api/me` + shared `requireAuth()` middleware ([#61](https://github.com/karkir0003/mocksignal/issues/61)).
2. **Phase 2 (Read-only public):** `GET /api/scorecards/:token` replacing the 3-call scorecard waterfall (`#60`).
3. **Phase 3 (Read-only authenticated):** `GET /api/history` and reference data (`GET /api/tracks`, `/api/rubrics`, `/api/questions`).
4. **Phase 4 (Transactional writes & lockdown):** `POST /api/evaluations` (atomic candidate + optional question + evaluation + scores), question/rubric mutations, and revoking direct browser/anon PostgREST access.
