# Documentation Index

Welcome to the MockSignal documentation repository. Technical specifications, design documents, and post-mortems are organized into categorical subdirectories based on their domain:

```
docs/
├── feature/   # User-facing features, product milestones, and application capability specs
├── bugfix/    # Bug analyses, reproduction steps, root-cause investigations, and fixes
└── devex/     # Developer experience, tooling, CI/CD, staging environments, and automation
```

---

## 🚀 Features (`docs/feature/`)
Product capabilities, user-facing flows, and core interview evaluation specifications:
- [V1_SPEC.md](./feature/V1_SPEC.md) — Initial foundation, scoring rubric definitions, question bank, and scorecard generation.
- [CANDIDATE_EVALUATION_HISTORY_SPEC.md](./feature/CANDIDATE_EVALUATION_HISTORY_SPEC.md) — Candidate evaluation history portal (`/history`), multi-evaluation tracking, and scorecard navigation.
- [STRIPE_TIPPING_SPEC.md](./feature/STRIPE_TIPPING_SPEC.md) — Candidate tip-the-interviewer integration via Stripe Checkout.
- [BEHAVIORAL_RUBRIC_SPEC.md](./feature/BEHAVIORAL_RUBRIC_SPEC.md) — Calibrated behavioral interview rubric (BARS 1–5), engineering signal anchors, and question bank onboarding.
- [API_INTERNALIZATION_SPEC.md](./feature/API_INTERNALIZATION_SPEC.md) — Hosting options analysis (Cloudflare Workers vs. Supabase Edge Functions vs. Node/Vercel), portable API boundary architecture, and Phase 1 Auth & Profile (`GET /api/v1/auth/profile`) spec (#60, #61).
- [INTERVIEWER_ROLE_SERVER_SPEC.md](./feature/interviewer-role/INTERVIEWER_ROLE_SERVER_SPEC.md) — Interviewer role permissions, RLS, custom questions, and audited role changes (#23).
- [INTERVIEWER_ONBOARDING_SPEC.md](./feature/interviewer-role/INTERVIEWER_ONBOARDING_SPEC.md) — Interviewer applications, admin approvals, and decision emails (#128, #26).

---

## 🐛 Bug Fixes (`docs/bugfix/`)
Bug investigations, regressions, and root-cause fix specifications:
- [MAGIC_LINK_BUG_SPEC.md](./bugfix/MAGIC_LINK_BUG_SPEC.md) — Investigation and fix for Supabase auth magic link redirects, session persistence, and error toast loops.
- [NETWORK_PAYLOAD_SCOPING_SPEC.md](./bugfix/NETWORK_PAYLOAD_SCOPING_SPEC.md) — Explicit Supabase column projections, track-scoped scorecard rubric queries, and bounded staff history pagination (#56).

---

## 🛠️ Developer Experience (`docs/devex/`)
Local environment tooling, staging environments, CI/CD, and test automation:
- [STAGING_PREVIEW_SPEC.md](./devex/STAGING_PREVIEW_SPEC.md) — Ephemeral Cloudflare Worker preview deployments with Zero Trust Access and isolated staging database lifecycle.
- [LOCAL_SUPABASE_MIGRATION_TESTING.md](./devex/LOCAL_SUPABASE_MIGRATION_TESTING.md) — Repeatable step-by-step workflow for creating, testing, and verifying local Supabase data migrations alongside `seed.sql`.
- [HONO_API_GUIDE.md](./devex/HONO_API_GUIDE.md) — Mental model for Hono routing, nested `/api/v1/*` sub-routers, `Bindings`, and adding new Worker API endpoints.
