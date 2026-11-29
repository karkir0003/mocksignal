# Behavioral Interview Rubric & Track Enhancement Spec

**Author**: Antigravity  
**Date**: November 29, 2026  
**Status**: In Review  
**Tracking Issue**: [#22 — Behavioral Interview Rubric Enhancement](https://github.com/karkir0003/mocksignal/issues/22)  
**Target Path**: `docs/feature/BEHAVIORAL_RUBRIC_SPEC.md`

---

## 1. Overview & Motivation

MockSignal supports multiple evaluation tracks (`dsa`, `lld`, `ai_coding`, `system_design`, `behavioral`). Currently, the behavioral track criteria in `public.rubric_criteria` rely on a legacy set of axes (`star_clarity`, `ownership`, `collaboration`, `communication`) that lack calibrated anchors, behavioral examples, and clear guidance for evaluating engineering leadership, communication signal, and decision-making under ambiguity.

Furthermore, interviewers conducting non-coding sessions often evaluate either a generalized **Behavioral Interview** (core values, cross-functional conflict, accountability) or a technical **Project Deep Dive** (technical trade-offs, scope, past architecture decisions). These should be pre-seeded into the Question Bank so interviewers can immediately select them from the bank without having to type custom titles each time.

---

## 2. Goals & Non-Goals

### Goals
- **Calibrated BARS Rubric**: Upgrade the behavioral track in `public.rubric_criteria` to 4 calibrated dimensions based on Amazon Bar Raiser principles and Behaviorally Anchored Rating Scales (BARS 1–5).
- **Structured Scale JSONB (`{ description, example }`)**: Represent each scale level in `scale_descriptions` as a structured object containing `description` (behavioral standard) and `example` (conversational "what it sounds like" quote) rather than concatenated strings.
- **Pre-Seeded Question Bank**: Ensure `"Behavioral Interview"` and `"Project Deep Dive"` exist as selectable questions under the `behavioral` track (`slug = 'behavioral'`).
- **Clean Migration & Isolation**: Migration must be idempotent, atomic, and self-verifying, ensuring any existing evaluations are preserved or safely mapped.

### Non-Goals
- Altering the core evaluation scoring engine or formula (scores remain calibrated 1–5).
- Modifying technical coding rubrics (`dsa`, `lld`, `system_design`, `ai_coding`).

---

## 3. Rubric Dimensions & BARS Scale Definitions

The 4 standardized behavioral dimensions are:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   BEHAVIORAL EVALUATION RUBRIC (BARS)                   │
├──────────────────────────┬─────────────────────────────────────────────┤
│ Dimension Key            │ Dimension Label                             │
├──────────────────────────┼─────────────────────────────────────────────┤
│ 1. star_clarity          │ Structured Communication & Signal (STAR)    │
│ 2. ownership             │ Ownership & Accountability                   │
│ 3. collaboration         │ Collaboration & Conflict Resolution         │
│ 4. ambiguity             │ Judgement, Ambiguity and Growth             │
└──────────────────────────┴─────────────────────────────────────────────┘
```

### 3.1. Dimension 1: `star_clarity`
- **Label**: Structured Communication & Signal (STAR)
- **What this measures**: Whether the candidate answers directly with a complete, concise past example (Situation, Task, Action, Result), clear personal ("I" vs. "we") attribution, verifiable outcomes, and composure under follow-up probing.
- **Scale Descriptions (1–5)**:
  - **1 - Very Poor**: Spoke in hypotheticals or generalities, rambled off-topic, or became evasive/defensive on follow-ups.  
    _What it sounds like_: *"Normally I'd just talk to the team and sort it out—it really depends on the situation."*
  - **2 - Below Bar**: Picked a real example, but spent most of the time on setup, hid behind "we", or needed repeated redirection to reach the point.  
    _What it sounds like_: *"Our org was re-architecting billing for six months, and we eventually got the migration done."*
  - **3 - Meets Bar**: Answered directly with a complete STAR story, a clear personal contribution ("I"), and a concrete outcome; adapted well to follow-ups.  
    _What it sounds like_: *"Checkout was timing out under load, so I added request retries and our error rate dropped."*
  - **4 - Strong**: Answered directly with a complete STAR story, explained why the approach was chosen over alternatives, and cited specific technical/project metrics; anticipated some follow-ups.  
    _What it sounds like_: *"To fix checkout timeouts, I compared queuing vs. caching, shipped Redis caching, and cut p95 from 900ms to 180ms."*
  - **5 - Exceptional**: Crisp, high signal narrative delivered with executive level clarity. Anticipates nearly all followups, tied personal decisions to quantified user/business impact, and stated what changed afterward (e.g., a new process or guardrail).  
    _What it sounds like_: *"I chose Redis caching over a DB index to cut p95 by 80%, lifted conversion 4%, and added a latency alert so regressions page us early."*

---

### 3.2. Dimension 2: `ownership`
- **Label**: Ownership & Accountability
- **What this measures**: Whether the candidate takes personal responsibility for outcomes (including failures), acts without waiting to be told, and owns problems past their immediate task boundary.
- **Scale Descriptions (1–5)**:
  - **1 - Very Poor**: Blamed teammates, managers, or external factors for failures, or walked away when a blocker appeared.  
    _What it sounds like_: *"QA missed the bug and my manager didn't prioritize it, so it shipped broken."*
  - **2 - Below Bar**: Executed assigned tasks only; waited for explicit direction when blocked or stopped at handoff without verifying the outcome.  
    _What it sounds like_: *"I finished my tickets on time and handed the deploy off, though I'm not sure if the issue got resolved."*
  - **3 - Meets Bar**: Owned assigned deliverables end-to-end, unblocked routine issues independently, and acknowledged personal mistakes without deflection.  
    _What it sounds like_: *"My migration script broke staging, so I rolled it back, fixed the lock issue, and verified the deploy myself."*
  - **4 - Strong**: Proactive within their team/project: spotted an unowned gap or risk without being asked, unblocked dependencies, and drove measurable team impact.  
    _What it sounds like_: *"No one owned our flaky CI suite, so I audited the top 10 failing tests, fixed the race conditions, and cut deploy wait times in half."*
  - **5 - Exceptional**: Stepped outside their assigned scope (cross-team or high-ambiguity), made tough trade-off calls under risk, and built lasting guardrails to prevent recurrence.  
    _What it sounds like_: *"Repeated billing mismatches weren't on my roadmap, so I traced the root cause across three services, shipped an idempotency fix, and added automated daily audits."*

---

### 3.3. Dimension 3: `collaboration`
- **Label**: Collaboration & Conflict Resolution
- **What this measures**: How the candidate navigates disagreement, incorporates feedback, and aligns peers or cross-functional stakeholders with competing priorities.
- **Scale Descriptions (1–5)**:
  - **1 - Very Poor**: Dismissed feedback, spoke negatively about peers, or went around/withdrew from teammates instead of resolving disagreement.  
    _What it sounds like_: *"They wouldn't listen to reason, so I stopped looping them in and shipped it my way."*
  - **2 - Below Bar**: Avoided necessary conflict or caved without surfacing trade-offs; struggled to articulate the other person's perspective fairly.  
    _What it sounds like_: *"I disagreed with the PM's scope, so I just stayed quiet and worked late to absorb it."*
  - **3 - Meets Bar**: Listened without defensiveness, represented the other person's view accurately, and reached a practical compromise with peers.  
    _What it sounds like_: *"I heard out the backend lead's schema concerns, and we agreed to ship v1 with an index and revisit partitioning later."*
  - **4 - Strong**: Used data, shared goals, and empathy to resolve cross-team or skeptical stakeholder friction and align everyone on a decision.  
    _What it sounds like_: *"I pulled mobile benchmarks to show Design why the animation hurt load time, and we co-designed a lighter version both teams backed."*
  - **5 - Exceptional**: De-escalated high-stakes disagreement, turned it into a stronger outcome than either original proposal, and built a repeatable alignment process.  
    _What it sounds like_: *"Engineering and Sales were deadlocked on custom asks; I introduced a joint scoring rubric that cut one-offs 60% and became our intake process."*

---

### 3.4. Dimension 4: `ambiguity`
- **Label**: Judgement, Ambiguity and Growth
- **What this measures**: How the candidate makes decisions under incomplete information or shifting priorities, weighs trade-offs, and applies lessons from mistakes or feedback. Intellectual humility and resilience.
- **Scale Descriptions (1–5)**:
  - **1 - Very Poor**: Froze without step-by-step instructions, guessed without checking assumptions, or refused to admit mistakes when proven wrong.  
    _What it sounds like_: *"Nobody gave us a spec, so we waited two weeks until the PM wrote every detail."*
  - **2 - Below Bar**: Reacted to whoever pushed loudest rather than stated criteria, or named a mistake without explaining what they learned or changed.  
    _What it sounds like_: *"Priorities changed mid-sprint, so I just worked on whatever came up in Slack first."*
  - **3 - Meets Bar**: Broke an unclear problem into concrete steps, made a reasonable call with available info, and shared an honest lesson from a mistake.  
    _What it sounds like_: *"Requirements were vague, so I wrote a 1-pager to confirm assumptions with the PM and shipped v1."*
  - **4 - Strong**: Defined explicit decision criteria (e.g., risk, reversibility, impact), sought data or feedback that tested their hunch, and explained trade-offs.  
    _What it sounds like_: *"With partial data, I ranked three options on reversibility and latency, tested with two users, and pivoted early."*
  - **5 - Exceptional**: Structured high-stakes ambiguity for others, reversed course candidly when evidence disproved their view, and turned the lesson into a repeatable team practice.  
    _What it sounds like_: *"When metrics contradicted my hypothesis, I paused rollout, shared a candid post-mortem, and added a pre-launch check the team still uses."*

---

## 4. Question Bank

The standard behavioral session formats:
- **`Behavioral Interview`**: Standard full-spectrum behavioral interview question covering leadership principles, past impact, and team dynamics.
- **`Project Deep Dive`**: Architectural, technical leadership, and past project deep dive question focused on end-to-end execution and technical trade-offs.

These questions exist under the `behavioral` track (`slug = 'behavioral'`) in the Question Bank, allowing interviewers to select the session format immediately without manual typing.

---

## 5. Database Migration Plan

A forward migration file (`supabase/migrations/20261129181500_enhance_behavioral_rubric_and_questions.sql`) will:
1. Lookup the `behavioral` track ID from `public.interview_types`.
2. Safe cleanup of deprecated criteria keys (`communication`) not present in the 4 calibrated dimensions.
3. Upsert the 4 calibrated criteria records with structured JSONB `{ description, example }` per level (1–5).
4. Run sanity verification assertions checking that exactly 4 criteria exist for `behavioral`.

---

## 6. Verification & Testing

1. **Database Assertion**: Migration executes within a transaction and verifies row counts.
2. **Typecheck & Unit Tests**: `yarn typecheck` and `yarn test` pass with 100% test coverage for rubrics and grading form components.
3. **Admin UI Experience**: When selecting the "Behavioral" track on `/admin`:
   - The Question dropdown presents "Behavioral Interview" and "Project Deep Dive".
   - The Rubric axis scoring loads the 4 new dimensions with the full BARS definitions and conversational quotes.
