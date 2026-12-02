# Testing Supabase Data Migrations Locally

Here is the repeatable step-by-step workflow whenever you are creating and testing a new local Supabase migration in MockSignal (especially migrations that mutate `public.*` seed data such as `rubric_criteria` or `questions`).

---

## Step-by-Step Workflow

### 1. Create your migration

```bash
supabase migration new <migration_name>
```

Edit the generated SQL file in `supabase/migrations/<timestamp>_<migration_name>.sql`. Follow the migration standards in `AGENTS.md` (idempotent `DO $$ ... END $$;` blocks, `ON CONFLICT` upserts, and self-verifying assertions).

---

### 2. Test the full migration chain locally

```bash
yarn db:reset
```

This verifies that all migrations in `supabase/migrations/`, followed by `supabase/seed.sql` and `supabase/dev-users.sql`, apply cleanly without errors.

---

### 3. Re-apply `public.*` data migrations on top of `seed.sql`

If your migration updates `public.*` seed data (like `rubric_criteria` or `questions`), re-apply it directly on top of the restored snapshot:

```bash
docker exec -i $(docker ps -qf "name=supabase_db_") psql -U postgres -d postgres < supabase/migrations/<timestamp>_<migration_name>.sql
```

> [!NOTE]
> **Why this is needed:** `yarn db:reset` runs `supabase/migrations/` *first* and then loads `supabase/seed.sql` (a data-only snapshot of production `public.*` tables). Because production does not yet contain your new migration's data changes, `seed.sql` overwrites those rows during the reset. Re-applying the migration file puts your new data changes back in place for local verification.

---

### 4. Start the local frontend against Docker

```bash
yarn dev:local --skip-reset
```

Verify the changes in the app at [http://localhost:5173](http://localhost:5173) and/or inspect tables in Supabase Studio at [http://127.0.0.1:54323](http://127.0.0.1:54323).

*(Using `--skip-reset` ensures `dev:local` keeps your re-applied migration state instead of wiping and re-seeding the database again.)*

---

### 5. Run full checks before committing

```bash
yarn verify
```

Runs `tsc -b` (typecheck), `vitest run` (unit & integration tests), and `vite build` (production bundle).

---

### 6. Commit, push, and open the PR

Once verified locally, commit your migration file (`supabase/migrations/<timestamp>_<migration_name>.sql`), push your branch, and open a PR against `main`. Merging to `main` triggers `.github/workflows/ci.yml` (`test-migrations`) and `.github/workflows/deploy-migrations.yml` to push pending migrations to production.
