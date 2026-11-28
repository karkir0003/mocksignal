# Staging Preview Spec

**Problem**
Pull requests previously lacked an isolated live preview environment. Pointing previews at production Supabase risks corrupting live candidate data, while per-PR Supabase database branching requires a paid plan.

**Use Case & Requirements**
- Spin up free, opt-in Cloudflare preview URLs (`pr-<num>-mocksignal.karkir0003.workers.dev`) for PRs.
- Guarantee zero writes or resets can touch production Supabase or send real emails.
- Pre-seed synthetic test accounts for admin, interviewer, and candidate testing.
- Restrict preview URLs to developers only while keeping production public.
- Auto-expire preview URLs within 24 hours (and delete immediately on PR close or unlabel).

**Approach**
- **Database isolation:** A dedicated free `mocksignal-staging` Supabase project holds zero production PII. On each deploy, `.github/workflows/deploy-staging.yml` verifies secrets do not reference production, resets the schema from `supabase/migrations/`, and seeds `supabase/dev-users.sql` over the IPv4 Session Pooler (`STAGING_SUPABASE_DB_URL`).
- **Opt-in deploys & 24h TTL:** Applying the `deploy-staging` PR label (or manual `workflow_dispatch` for ad-hoc testing without a PR) builds with `VITE_ENABLE_DEV_LOGIN=true`, deploys via `wrangler preview` (`previews.vars` in `wrangler.json`, `RESEND_API_KEY` unset), and posts the URL and test credentials on the PR. Previews tear down on close/unlabel, after 24 hours via an hourly cron (tunable threshold), or on demand via `workflow_dispatch` (`action=expire`).
- **Access control:** Cloudflare Zero Trust Access (`Previews only` on `*-mocksignal.karkir0003.workers.dev`) restricts previews to approved developer emails without affecting production.
