# Hono & Worker API Concepts Guide

A quick mental model for how Hono routing works in MockSignal (`server/index.ts` → `functions/api/`).

---

## 1. What Hono Is
Hono is a lightweight router and middleware layer built on Web Standard `Request` and `Response` (like Express, but designed for Cloudflare Workers' `fetch(request, env)` model).

Instead of writing `if (url.pathname === ... && req.method === ...)` by hand, Hono matches the path + HTTP method, runs any middleware (like auth), and hands your handler a single **Context** object `c`.

---

## 2. How Nested Routers Work ("The Router Thing")

In `functions/api/`, we split routes into small **sub-routers** (`new Hono()`) by domain and mount them into one main app (`functions/api/app.ts`).

When a browser requests `GET /api/v1/health`, each router strips its own prefix as the request walks down the tree:

```mermaid
flowchart TD
    Req["Incoming: GET /api/v1/health"] --> Entry["server/index.ts or vite.config.ts: startsWith('/api/')"]
    Entry -->|"apiApp.fetch(request, env)"| App["functions/api/app.ts: basePath('/api') -> sees /v1/health"]
    App -->|"app.route('/v1', v1)"| V1["v1 sub-router -> sees /health"]
    V1 -->|"v1.route('/health', healthRoutes)"| Health["functions/api/v1/health.ts -> sees /"]
    Health -->|"healthRoutes.get('/', handler)"| Res["c.json returns 200 JSON"]
```

**Why nest routers like this?**
- Each route file (`health.ts`, future `auth.ts`, `scorecards.ts`, `evaluations.ts`) stays small and only thinks about its own relative paths (`/` or `/:token`).
- `functions/api/app.ts` acts as the single table of contents showing every mounted route and version.
- Moving all of `v1` to `v2` later—or applying middleware like auth to `/v1/evaluations/*`—takes one line in `app.ts`.

---

## 3. Core Hono Concepts Used Here

| Concept | Where in MockSignal | What It Does |
| :--- | :--- | :--- |
| **`Bindings` generic** | `new Hono<{ Bindings: WorkerApiEnv }>()` | Tells TypeScript what keys live on `c.env` (Cloudflare `vars`/secrets or Vite `.env`). |
| **Context (`c`)** | `(c) => c.json(...)` | Replaces Express's `(req, res)`. Gives you `c.req.param('token')`, `c.req.header(...)`, `c.env`, and response builders like `c.json(body, status)`. |
| **`basePath('/api')`** | `functions/api/app.ts` | Prefixes every route, `notFound`, and `onError` on `app` with `/api` automatically. |
| **`app.route(prefix, subApp)`** | `v1.route('/health', healthRoutes)` | Mounts a child `Hono` router under a URL prefix. |
| **`app.notFound(...)`** | `functions/api/app.ts` | Top-level catch-all returning JSON `404` for any unknown `/api/*` path or unregistered HTTP method (so API misses never return HTML). |
| **`app.onError(...)`** | `functions/api/app.ts` | Top-level error handler turning uncaught exceptions into JSON `500`. |
| **Middleware (`app.use`)** | Upcoming in `#61` / `#54` | Runs before route handlers (e.g., verify JWT once, attach `user`/`profile` to `c.set(...)`, or short-circuit with `401`/`403`). |
| **`apiApp.request(...)`** | `src/test/api/worker-api-boilerplate.test.ts` | Hono's built-in test helper—executes routes directly in Vitest without starting an HTTP server. |

---

## 4. Recipe: Adding a New `/api/v1/*` Endpoint

1. **Create a domain router** in `functions/api/v1/<domain>.ts`:
   ```ts
   import { Hono } from 'hono';
   import type { WorkerApiEnv } from '../_shared/env';

   export const exampleRoutes = new Hono<{ Bindings: WorkerApiEnv }>();

   exampleRoutes.get('/:id', (c) => {
     const id = c.req.param('id');
     return c.json({ id });
   });
   ```
2. **Mount it in `functions/api/app.ts`:**
   ```ts
   v1.route('/examples', exampleRoutes); // Serves GET /api/v1/examples/:id
   ```
3. **Add unit tests in `src/test/`** using `apiApp.request('/api/v1/examples/123', {}, testEnv)`—both `yarn dev` (`vite.config.ts`) and Cloudflare Workers (`server/index.ts`) pick it up automatically.
