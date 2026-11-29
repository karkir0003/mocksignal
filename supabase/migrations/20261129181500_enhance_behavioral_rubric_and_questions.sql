-- Migration: 20261129181500_enhance_behavioral_rubric_and_questions.sql
-- Description:
-- Updates the Behavioral interview track rubric criteria to the 4 BARS-calibrated dimensions:
--   - star_clarity: 'Structured Communication & Signal (STAR)'
--   - ownership: 'Ownership & Accountability'
--   - collaboration: 'Collaboration & Conflict Resolution'
--   - ambiguity: 'Judgement, Ambiguity and Growth'
-- Uses structured JSONB per level: { "description": "...", "example": "..." }.
-- Idempotent and self-verifying.

DO $$
DECLARE
  v_behavioral_type_id uuid;
  v_criteria_count int;
BEGIN
  -- 1. Look up the Behavioral interview track ID
  SELECT id INTO v_behavioral_type_id
  FROM public.interview_types
  WHERE slug = 'behavioral';

  IF v_behavioral_type_id IS NULL THEN
    RAISE EXCEPTION 'MIGRATION ABORTED: Interview type "behavioral" not found in interview_types table';
  END IF;

  -- 2. Deactivate or delete old criteria keys if any existed that do not map to the 4 dimensions
  DELETE FROM public.rubric_criteria
  WHERE interview_type_id = v_behavioral_type_id
    AND criterion_key NOT IN ('star_clarity', 'ownership', 'collaboration', 'ambiguity');

  -- 3. Upsert the 4 calibrated BARS rubric criteria with structured { description, example } JSONB
  INSERT INTO public.rubric_criteria (interview_type_id, criterion_key, label, display_order, scale_descriptions)
  VALUES
    (
      v_behavioral_type_id,
      'star_clarity',
      'Structured Communication & Signal (STAR)',
      1,
      '{
        "1": {
          "description": "Spoke in hypotheticals or generalities, rambled off-topic, or became evasive/defensive on follow-ups.",
          "example": "Normally I''d just talk to the team and sort it out—it really depends on the situation."
        },
        "2": {
          "description": "Picked a real example, but spent most of the time on setup, hid behind \"we\", or needed repeated redirection to reach the point.",
          "example": "Our org was re-architecting billing for six months, and we eventually got the migration done."
        },
        "3": {
          "description": "Answered directly with a complete STAR story, a clear personal contribution (\"I\"), and a concrete outcome; adapted well to follow-ups.",
          "example": "Checkout was timing out under load, so I added request retries and our error rate dropped."
        },
        "4": {
          "description": "Answered directly with a complete STAR story, explained why the approach was chosen over alternatives, and cited specific technical/project metrics; anticipated some follow-ups.",
          "example": "To fix checkout timeouts, I compared queuing vs. caching, shipped Redis caching, and cut p95 from 900ms to 180ms."
        },
        "5": {
          "description": "Crisp, high signal narrative delivered with executive level clarity. Anticipates nearly all followups, tied personal decisions to quantified user/business impact, and stated what changed afterward.",
          "example": "I chose Redis caching over a DB index to cut p95 by 80%, lifted conversion 4%, and added a latency alert so regressions page us early."
        }
      }'::jsonb
    ),
    (
      v_behavioral_type_id,
      'ownership',
      'Ownership & Accountability',
      2,
      '{
        "1": {
          "description": "Blamed teammates, managers, or external factors for failures, or walked away when a blocker appeared.",
          "example": "QA missed the bug and my manager didn''t prioritize it, so it shipped broken."
        },
        "2": {
          "description": "Executed assigned tasks only; waited for explicit direction when blocked or stopped at handoff without verifying the outcome.",
          "example": "I finished my tickets on time and handed the deploy off, though I''m not sure if the issue got resolved."
        },
        "3": {
          "description": "Owned assigned deliverables end-to-end, unblocked routine issues independently, and acknowledged personal mistakes without deflection.",
          "example": "My migration script broke staging, so I rolled it back, fixed the lock issue, and verified the deploy myself."
        },
        "4": {
          "description": "Proactive within their team/project: spotted an unowned gap or risk without being asked, unblocked dependencies, and drove measurable team impact.",
          "example": "No one owned our flaky CI suite, so I audited the top 10 failing tests, fixed the race conditions, and cut deploy wait times in half."
        },
        "5": {
          "description": "Stepped outside their assigned scope (cross-team or high-ambiguity), made tough trade-off calls under risk, and built lasting guardrails to prevent recurrence.",
          "example": "Repeated billing mismatches weren''t on my roadmap, so I traced the root cause across three services, shipped an idempotency fix, and added automated daily audits."
        }
      }'::jsonb
    ),
    (
      v_behavioral_type_id,
      'collaboration',
      'Collaboration & Conflict Resolution',
      3,
      '{
        "1": {
          "description": "Dismissed feedback, spoke negatively about peers, or went around/withdrew from teammates instead of resolving disagreement.",
          "example": "They wouldn''t listen to reason, so I stopped looping them in and shipped it my way."
        },
        "2": {
          "description": "Avoided necessary conflict or caved without surfacing trade-offs; struggled to articulate the other person''s perspective fairly.",
          "example": "I disagreed with the PM''s scope, so I just stayed quiet and worked late to absorb it."
        },
        "3": {
          "description": "Listened without defensiveness, represented the other person''s view accurately, and reached a practical compromise with peers.",
          "example": "I heard out the backend lead''s schema concerns, and we agreed to ship v1 with an index and revisit partitioning later."
        },
        "4": {
          "description": "Used data, shared goals, and empathy to resolve cross-team or skeptical stakeholder friction and align everyone on a decision.",
          "example": "I pulled mobile benchmarks to show Design why the animation hurt load time, and we co-designed a lighter version both teams backed."
        },
        "5": {
          "description": "De-escalated high-stakes disagreement, turned it into a stronger outcome than either original proposal, and built a repeatable alignment process.",
          "example": "Engineering and Sales were deadlocked on custom asks; I introduced a joint scoring rubric that cut one-offs 60% and became our intake process."
        }
      }'::jsonb
    ),
    (
      v_behavioral_type_id,
      'ambiguity',
      'Judgement, Ambiguity and Growth',
      4,
      '{
        "1": {
          "description": "Froze without step-by-step instructions, guessed without checking assumptions, or refused to admit mistakes when proven wrong.",
          "example": "Nobody gave us a spec, so we waited two weeks until the PM wrote every detail."
        },
        "2": {
          "description": "Reacted to whoever pushed loudest rather than stated criteria, or named a mistake without explaining what they learned or changed.",
          "example": "Priorities changed mid-sprint, so I just worked on whatever came up in Slack first."
        },
        "3": {
          "description": "Broke an unclear problem into concrete steps, made a reasonable call with available info, and shared an honest lesson from a mistake.",
          "example": "Requirements were vague, so I wrote a 1-pager to confirm assumptions with the PM and shipped v1."
        },
        "4": {
          "description": "Defined explicit decision criteria (e.g., risk, reversibility, impact), sought data or feedback that tested their hunch, and explained trade-offs.",
          "example": "With partial data, I ranked three options on reversibility and latency, tested with two users, and pivoted early."
        },
        "5": {
          "description": "Structured high-stakes ambiguity for others, reversed course candidly when evidence disproved their view, and turned the lesson into a repeatable team practice.",
          "example": "When metrics contradicted my hypothesis, I paused rollout, shared a candid post-mortem, and added a pre-launch check the team still uses."
        }
      }'::jsonb
    )
  ON CONFLICT (interview_type_id, criterion_key) DO UPDATE SET
    label = EXCLUDED.label,
    display_order = EXCLUDED.display_order,
    scale_descriptions = EXCLUDED.scale_descriptions;

  -- 4. Verification Assertions
  SELECT COUNT(*) INTO v_criteria_count
  FROM public.rubric_criteria
  WHERE interview_type_id = v_behavioral_type_id;

  IF v_criteria_count != 4 THEN
    RAISE EXCEPTION 'MIGRATION VERIFICATION FAILED: Expected 4 behavioral criteria, found %', v_criteria_count;
  END IF;
END $$;
