# Spec: Local & CI ES256 (JWKS) Auth Parity for MockSignal

## 1. Objective
Achieve local and CI authentication parity with production's asymmetric `ES256` (P-256) JWKS verification so local sign-ins, Worker JWT checks, and PostgREST requests work reliably without committing key material or altering production's key management.

## 2. Architecture & Environment Boundaries
| Environment | Signing / Key Source | JWKS Discovery Endpoint | Worker Config Binding |
| :--- | :--- | :--- | :--- |
| **Local Dev (`dev-local.mjs`, `clone.mjs`)** | `supabase/signing_keys.json` (gitignored, JSON array of `ES256` JWKs) | `http://127.0.0.1:54321/auth/v1/.well-known/jwks.json` | Local `SUPABASE_URL` + live `ANON_KEY` from `supabase status -o json` |
| **CI Migrations (`test-migrations`)** | Ephemeral `supabase/signing_keys.json` provisioned per run | Ephemeral local Auth stack | N/A (SQL/RLS/data-quality checks) |
| **Staging / Production** | Hosted Supabase Dashboard managed signing keys | `https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json` | Hosted `SUPABASE_URL` + hosted anon/publishable key (no local keys or URLs) |

## 3. Configuration & Git Hygiene
* **`supabase/config.toml`**: Set `[auth].signing_keys_path = "./signing_keys.json"` for local GoTrue. Never push local auth key paths to hosted production via config-push workflows.
* **`.gitignore`**: Ignore `supabase/signing_keys.json`, `supabase/signing_keys.json.tmp`, and `supabase/signing_keys.json.bak`.

## 4. Signing Key Provisioning Contract (`supabase/scripts/ensure-signing-key.mjs`)
* **Exports & CLI**: Export `ensureSigningKey({ rotate = false, keyPath })` and support standalone CLI invocation (`--rotate` / `--rotate-signing-key`).
* **Idempotency**: If `keyPath` already parses as a non-empty JSON array and `rotate` is `false`, return `false` without mutating the file.
* **CLI Order-of-Operations Workaround**: Because `signing_keys_path` causes `supabase gen signing-key` to fail on a missing file in affected CLI versions, back up any existing file on `rotate`, seed `[]` if missing/rotating, and restore the backup if the CLI errors.
* **Output Normalization & Atomicity**: Extract JSON from CLI output (or read back `keyPath` if written in place), normalize to a non-empty array, and atomically replace `keyPath` via `.tmp` + `rename`.
* **No Silent Crypto Fallback**: Do not hand-roll JWK keypairs in Node `crypto` as a fallback; fail loudly with exit code, `stdout`, and `stderr` so CLI regressions surface immediately.

## 5. Lifecycle Integration & Drift Prevention
* **`dev-local.mjs` & `clone.mjs`**: Call `ensureSigningKey` before `supabase start`. If `ensureSigningKey({ rotate: true })` returns `true` while the stack is already running, restart local Supabase so JWKS reloads.
* **Env Sync (Fixes PostgREST `401`s)**: Always refresh local client/Worker env bindings from `supabase status -o json` after start/reset/rotation so stale `ANON_KEY` values cannot cause `401` responses on `/rest/v1/*`.
* **`.github/workflows/ci.yml`**: In `test-migrations`, run `node supabase/scripts/ensure-signing-key.mjs` immediately after `supabase/setup-cli` and before `supabase start`. Deploy workflows must never invoke it.

## 6. Acceptance Criteria & Smoke Checks
* **Cold start & rotation**: Deleting `supabase/signing_keys.json` and running `yarn dev:local -- --skip-reset` (or `ensure-signing-key.mjs --rotate`) exits `0` with no leftover `.tmp`/`.bak` files.
* **Auth & REST parity**: Local `/.well-known/jwks.json` serves an `ES256` / `P-256` key, `GET /api/v1/auth/profile` succeeds after login, and `GET /api/v1/rubrics/:interview_type_id?active=true` returns `200` (not `401`/`502`).
* **Prod isolation**: `git status` shows no `signing_keys.json`, deploy configs contain no `127.0.0.1` overrides, and hosted `/.well-known/jwks.json` + `/api/v1/auth/profile` pass post-deploy.