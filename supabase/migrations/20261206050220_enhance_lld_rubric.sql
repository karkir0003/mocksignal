-- Replace DSA-copied rubric criteria on LLD Coding with 1-5 BARS LLD criteria (Issue #46)
DO $$
DECLARE
  v_lld_id uuid;
BEGIN
  SELECT id INTO v_lld_id FROM public.interview_types WHERE slug = 'lld';

  IF v_lld_id IS NULL THEN
    RAISE EXCEPTION 'Interview type with slug "lld" not found';
  END IF;

  -- Preserve historical evaluation_scores by deactivating old DSA keys on LLD
  UPDATE public.rubric_criteria
  SET is_active = false
  WHERE interview_type_id = v_lld_id
    AND criterion_key IN ('optimality', 'communication', 'ds_language', 'complexity', 'product_system');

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
      v_lld_id,
      'domain_modeling',
      'Domain Modeling & Interfaces',
      1,
      true,
      '{
        "1": {
          "description": "Put all logic into a single god-class or procedural script with no entity boundaries.",
          "example": "Puts ParkingLot, Ticket, Payment, and raw dicts all inside one monolithic class/file."
        },
        "2": {
          "description": "Created noun classes, but exposed mutable internal state directly, mixed I/O into domain models, or created circular dependencies.",
          "example": "Exposes public mutable lists (lot.spots.append(...)) or puts print/JSON formatting inside entity methods."
        },
        "3": {
          "description": "Separated core domain models from orchestration/service logic with clear public method signatures.",
          "example": "Defines Spot, Ticket, and ParkingLotService with explicit park() / unpark() contracts."
        },
        "4": {
          "description": "Encapsulated state invariants inside entity/service methods and used composition over deep inheritance.",
          "example": "Delegates spot allocation via composition (Floor + SpotAllocator) instead of subclassing every vehicle/spot combo."
        },
        "5": {
          "description": "Established clean layer boundaries (domain entities, storage/repository abstraction, orchestration service) where all state transitions are enforced inside domain/service methods with zero cross-layer leakage.",
          "example": "Domain entities enforce invariants, storage sits behind a clean interface, and no I/O or persistence details leak into business logic."
        }
      }'::jsonb
    ),
    (
      v_lld_id,
      'requirements_communication',
      'Requirements & Communication',
      2,
      true,
      '{
        "1": {
          "description": "Jumped straight into writing classes without clarifying requirements, or could not explain how components interact when asked.",
          "example": "Starts typing class ParkingLot immediately on an open-ended prompt; stalls when asked how Ticket links to Payment."
        },
        "2": {
          "description": "Asked only surface-level questions or got stuck in unfocused discussion; struggled to adjust when the interviewer clarified a constraint.",
          "example": "Spends 20 minutes debating UI/DB details unprompted, or rewrites haphazardly when a rule changes."
        },
        "3": {
          "description": "Clarified core functional requirements and input/output expectations before coding, outlined main entities upfront, and answered probes coherently.",
          "example": "\"Before coding: do we need multi-floor support and hourly pricing? Here are the 4 entities and main park/unpark flow.\""
        },
        "4": {
          "description": "Explicitly scoped in-scope vs. out-of-scope (e.g., in-memory vs. DB), clarified non-functional constraints (concurrency, validation), and explained design trade-offs before coding.",
          "example": "\"I''ll scope out payment gateway retries for v1, keep state in-memory behind a repo interface, and use Strategy for pricing since rules will change.\""
        },
        "5": {
          "description": "Kept design-to-code pacing tight, mapped a mid-round requirement twist cleanly onto the design without losing momentum, and traced an end-to-end scenario (happy + failure path) aloud.",
          "example": "Locks scope quickly, pivots smoothly when asked to add EV charging mid-round, and walks through a full reserve -> fail -> release flow across objects."
        }
      }'::jsonb
    ),
    (
      v_lld_id,
      'code_quality',
      'Code Quality, Idioms & Correctness',
      3,
      true,
      '{
        "1": {
          "description": "Left incomplete pseudocode or broken syntax; failed to implement one working end-to-end flow or misused basic collections.",
          "example": "Uses a list scan for every ID lookup or never finishes a single callable park() / book() flow."
        },
        "2": {
          "description": "Wrote long, tangled methods with duplicated logic, magic strings/numbers, or API/syntax friction that left edge cases broken.",
          "example": "Repeats status-check blocks across methods using raw strings (\"booked\", \"BOOKED\") and leaves flows untested."
        },
        "3": {
          "description": "Wrote readable, idiomatic code with appropriate collections/enums and implemented a working end-to-end happy-path flow.",
          "example": "Uses a dict/map + Enum for statuses and runs a basic main driver to verify the core flow."
        },
        "4": {
          "description": "Structured code into small, single-responsibility methods with clear naming/typing, avoided duplication, and ran a driver/tests covering both happy and edge cases.",
          "example": "Extracts validation/lookup helpers, uses typed models/dataclasses, and tests empty, duplicate, and capacity-full cases."
        },
        "5": {
          "description": "Shipped clean, modular, bug-free code using strong language idioms (e.g., Protocol/interfaces, immutable value objects) and wrote automated unit tests covering happy, boundary, and failure paths.",
          "example": "Writes isolated unit tests with pytest/unittest (or equivalent) proving core invariants and error paths pass without manual debugging."
        }
      }'::jsonb
    ),
    (
      v_lld_id,
      'extensibility',
      'Extensibility & Design Patterns',
      4,
      true,
      '{
        "1": {
          "description": "Hardcoded business rules in monolithic if/else chains; adding a single new variant requires rewriting core methods.",
          "example": "Hardcodes \"CAR\" -> $10, \"TRUCK\" -> $20 inside unpark() across multiple branches."
        },
        "2": {
          "description": "Either coupled concrete implementations tightly, or over-engineered with unnecessary patterns (Factories/Singletons/Observers) that added boilerplate without real flexibility.",
          "example": "Builds an AbstractFeeFactoryBuilder for a single flat fee, or wires concrete StripeClient directly inside Order."
        },
        "3": {
          "description": "Parameterized key configuration/rules (rates, limits, strategies) rather than hardcoding constants; extensions require only localized edits.",
          "example": "Passes a fee schedule/config dict into the service instead of magic numbers."
        },
        "4": {
          "description": "Isolated likely change points behind interfaces (e.g., PricingStrategy, NotificationChannel), justified the pattern choice, and handled a follow-up with minimal edits.",
          "example": "\"Pricing rules vary by vehicle/time, so I''ll pull PricingStrategy out as an interface—here''s how EV surge slots right in.\""
        },
        "5": {
          "description": "Designed clean extension seams so a new variant is added purely by implementing a new class/module without modifying core orchestration, while intentionally keeping stable parts simple.",
          "example": "Adds a new split/pricing/allocator rule in one new class with zero edits to Service, and explains why other parts did not need a pattern."
        }
      }'::jsonb
    ),
    (
      v_lld_id,
      'reliability_concurrency',
      'Reliability, State & Concurrency',
      5,
      true,
      '{
        "1": {
          "description": "Ignored invalid inputs and illegal state transitions; allowed silent data corruption (double-booking, negative balances, double-refunds).",
          "example": "Lets two vehicles claim the same Spot, or allows a split that does not sum to the total silently."
        },
        "2": {
          "description": "Added ad-hoc checks only when prompted; returned inconsistent errors (None vs. -1) or left multi-step updates half-completed on failure.",
          "example": "Updates balances before validating all participants, leaving partial state if validation fails."
        },
        "3": {
          "description": "Validated public inputs, raised/returned explicit domain errors, and guarded basic state-machine transitions.",
          "example": "Rejects negative/zero splits with InvalidSplitError and blocks unpark() on an already-closed ticket."
        },
        "4": {
          "description": "Enforced end-to-end state invariants (duplicate/idempotency guards, atomic or rolled-back multi-step updates) and spotted race conditions if shared state applies.",
          "example": "Validates the full transaction before mutating balances, guards duplicate requests, and flags check-then-act races where relevant."
        },
        "5": {
          "description": "Built atomic rollback/failure recovery and independently caught and resolved subtle domain invariants (e.g., penny-rounding conservation, cycles, TTL/eviction)—plus fine-grained locking or optimistic versioning when concurrency applies.",
          "example": "Unprompted, spots float/cent-remainder drift in $100 / 3, switches to integer cents with deterministic remainder distribution, or uses per-resource locks when multi-threaded."
        }
      }'::jsonb
    )
  ON CONFLICT (interview_type_id, criterion_key) DO UPDATE SET
    label = EXCLUDED.label,
    display_order = EXCLUDED.display_order,
    is_active = EXCLUDED.is_active,
    scale_descriptions = EXCLUDED.scale_descriptions;
END $$;