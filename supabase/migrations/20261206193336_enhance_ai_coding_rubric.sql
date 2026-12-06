-- Upgrade AI-Enabled Coding rubric_criteria to 1-5 BARS format
DO $$
DECLARE
  v_ai_id uuid;
BEGIN
  SELECT id INTO v_ai_id FROM public.interview_types WHERE slug = 'ai_coding';

  IF v_ai_id IS NULL THEN
    RAISE EXCEPTION 'Interview type with slug "ai_coding" not found';
  END IF;

  -- Preserve historical evaluation_scores by deactivating old keys
  UPDATE public.rubric_criteria
  SET is_active = false
  WHERE interview_type_id = v_ai_id
    AND criterion_key IN (
      'optimality',
      'communication',
      'ds_language',
      'complexity',
      'product_system',
      'ai_fluency'
    );

  INSERT INTO public.rubric_criteria (
    interview_type_id,
    criterion_key,
    label,
    display_order,
    is_active,
    scale_descriptions
  )
  VALUES
    (
      v_ai_id,
      'problem_framing',
      'Problem Framing & Technical Decisions',
      1,
      true,
      '{
        "1": {
          "description": "Skipped clarifying requirements or reading starter code; pasted the prompt straight into AI to let the model decide what to build or fix.",
          "example": "Copies the prompt into AI before inspecting existing files, failing tests, or constraints."
        },
        "2": {
          "description": "Skimmed superficially and prompted before picking a direction; missed obvious design flaws, performance bottlenecks, or product edge cases.",
          "example": "Accepts an AI-suggested O(n^2) scan, tight coupling, or misses core failure cases until prompted."
        },
        "3": {
          "description": "Clarified core requirements (and traced existing entry points if provided), then stated a working design/approach before prompting AI.",
          "example": "\"I see how Store routes updates. Before prompting, I''ll add a validation layer and keep state isolated here—does tie-breaking favor oldest first?\""
        },
        "4": {
          "description": "Scoped edge/scale constraints upfront, compared design alternatives on trade-offs (complexity, maintainability, product fit), and locked a clear plan before prompting.",
          "example": "\"An in-memory list scan won''t scale if records grow; I''ll index by ID and separate the parser so we can extend formats cleanly.\""
        },
        "5": {
          "description": "Surfaced hidden scale, concurrency, or product risks early, justified the chosen architecture clearly, and adapted the plan cleanly when later phases or bugs shifted constraints.",
          "example": "Spots a concurrency, schema, or backward-compatibility risk upfront, chooses the right boundary, and immediately identifies what changes when Phase 2 adds a new constraint."
        }
      }'::jsonb
    ),
    (
      v_ai_id,
      'code_ownership',
      'Code Quality, Comprehension & Ownership',
      2,
      true,
      '{
        "1": {
          "description": "Accepted AI-generated code blindly; could not explain what kept lines do or how they fit the codebase.",
          "example": "Accepts a 100-line AI diff without reading it; when asked \"why is this helper here?\", cannot answer."
        },
        "2": {
          "description": "Kept bloated, duplicated, or off-pattern AI code, or re-prompted AI for trivial 1-line edits instead of fixing them directly by hand.",
          "example": "Leaves duplicated validation blocks or spends 30 seconds prompting AI to rename a variable or fix a typo."
        },
        "3": {
          "description": "Read AI output before accepting, cleaned up surface naming/style, and explained the main logic when asked.",
          "example": "\"I kept the AI''s retry loop, renamed the variables to match the service, and removed the extra wrapper.\""
        },
        "4": {
          "description": "Refactored AI diffs into modular code, fixed simple issues directly by hand, caught clear AI flaws (suboptimal DS, missing errors) before running, and defended design choices.",
          "example": "\"The AI used a list scan and swallowed the exception—I swapped it to a dict lookup and raised a domain error instead.\""
        },
        "5": {
          "description": "Kept surgical, zero-bloat diffs, caught subtle/non-obvious AI bugs (off-by-one, shared state, race condition) on inspection before testing, and modified any part effortlessly on follow-up.",
          "example": "Spots a subtle state mutation or boundary bug in the AI''s diff on inspection, fixes it cleanly, and explains every trade-off."
        }
      }'::jsonb
    ),
    (
      v_ai_id,
      'ai_verification_debugging',
      'Verification, Testing & Debugging',
      3,
      true,
      '{
        "1": {
          "description": "Never ran tests or waited until the end with broken code; guessed blindly or pasted \"fix this\" prompts without reading errors.",
          "example": "Runs pytest once at minute 55 with 12 failures, or pastes a raw traceback into AI without diagnosing."
        },
        "2": {
          "description": "Ran only the provided happy-path check (or told AI \"write tests\" without specifying cases); got stuck in trial-and-error prompt loops when debugging.",
          "example": "Sees the 1 sample test pass and declares \"done\", missing empty inputs, duplicates, or state leaks."
        },
        "3": {
          "description": "Ran code frequently after each small change, verified happy + basic edge cases, and traced failures to a concrete root cause.",
          "example": "Follows an edit -> run -> verify loop and tests empty/null and basic boundary inputs."
        },
        "4": {
          "description": "Specified and verified targeted boundary, error, and regression test cases (written directly or delegated to AI with explicit cases) and debugged with a clear hypothesis before fixing.",
          "example": "\"It failed on duplicate timestamps—let me isolate a minimal repro, check the boundary, and add a regression test.\""
        },
        "5": {
          "description": "Ran a disciplined test-first or tight verification loop across phases, specified stress/scale tests that caught subtle AI bottlenecks or state bugs, and isolated root causes with evidence.",
          "example": "Adds a scale test exposing an AI O(n^2) bottleneck or state leak, pinpoints the exact line, and confirms zero regressions."
        }
      }'::jsonb
    ),
    (
      v_ai_id,
      'ai_delegation',
      'AI Delegation & Prompting',
      4,
      true,
      '{
        "1": {
          "description": "One-shotted the entire prompt into AI vaguely, or refused to use AI when expected.",
          "example": "Pastes the full prompt and asks \"solve this\", or types 100 lines of boilerplate by hand."
        },
        "2": {
          "description": "Over-prompted trivial 1-line fixes, gave noisy context, or looped on vague prompts without a spec.",
          "example": "Spends 3 prompts fixing a typo or off-by-one they could edit in 2 seconds."
        },
        "3": {
          "description": "Used AI for scaffolding/boilerplate with basic context, and handled small edits directly.",
          "example": "\"Generate the Ticket model and test skeleton—I''ll write the core logic.\""
        },
        "4": {
          "description": "Used spec-first delegation—defined signatures, constraints, or failing tests before prompting bounded subtasks, and edited small fixes directly.",
          "example": "\"Implement find_spot() in allocator.py to pass these 2 failing tests; don''t touch models.py.\""
        },
        "5": {
          "description": "Drove a tight spec-driven loop—supplied minimal context (invariants, failing traces, or structured rules/skills), used AI to challenge edge cases against the spec, and switched seamlessly between manual and AI edits.",
          "example": "Defines the interface/invariants first, prompts AI for counterexamples against the spec, and edits 2-line fixes directly."
        }
      }'::jsonb
    ),
    (
      v_ai_id,
      'communication_collaboration',
      'Communication & Collaboration',
      5,
      true,
      '{
        "1": {
          "description": "Went silent while chatting with AI, could not explain AI-written code when asked, or ignored interviewer nudges.",
          "example": "Spends 10 minutes reading/pasting AI output in silence; cannot explain why a block was added."
        },
        "2": {
          "description": "Narrated syntax line-by-line or read AI responses verbatim without summarizing decisions or checking in.",
          "example": "Reads the AI''s 4-paragraph explanation aloud instead of stating what they are actually changing."
        },
        "3": {
          "description": "Explained their plan before prompting, summarized what they kept from AI, and answered interviewer questions coherently.",
          "example": "\"I asked AI for the parser skeleton; I''m keeping the regex split and adding error handling next.\""
        },
        "4": {
          "description": "Narrated why they prompted, what they rejected/edited in AI diffs, aligned before shifting phases, and answered follow-ups clearly when probed.",
          "example": "\"AI suggested a global lock, which blocks reads—I''m rejecting that and locking per bucket instead.\""
        },
        "5": {
          "description": "Surfaced trade-offs before being asked, immediately named which invariant broke on a follow-up before touching AI, and walked through final verification aloud.",
          "example": "\"Phase 2 breaks our global counter—I''ll key by tenant_id instead of adding a new store, and here is the passing edge-case trace.\""
        }
      }'::jsonb
    )
  ON CONFLICT (interview_type_id, criterion_key) DO UPDATE SET
    label = EXCLUDED.label,
    display_order = EXCLUDED.display_order,
    is_active = EXCLUDED.is_active,
    scale_descriptions = EXCLUDED.scale_descriptions;
END $$;