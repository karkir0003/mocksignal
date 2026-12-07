-- Upgrade System Design (`system_design`) rubric criteria to calibrated 1-5 BARS anchors
DO $$
DECLARE
  v_sys_id uuid;
  v_active_count int;
BEGIN
  SELECT id INTO v_sys_id
  FROM public.interview_types
  WHERE slug = 'system_design';

  IF v_sys_id IS NULL THEN
    RAISE EXCEPTION 'MIGRATION ABORTED: Interview type with slug "system_design" not found';
  END IF;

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
      v_sys_id,
      'requirements',
      'Requirements & Scope Framing',
      1,
      true,
      '{
        "1": {
          "description": "Jumped into drawing boxes/schemas without clarifying features, scale, or constraints",
          "example": "Sketches load balancers and Kafka in minute 2 without asking what the system does"
        },
        "2": {
          "description": "Asked surface questions, missed key non-functional constraints (latency, consistency, read/write ratio), or failed to bound scope",
          "example": "Lists 10 features without prioritizing, or designs for 100 QPS on a 100k QPS prompt"
        },
        "3": {
          "description": "Clarified core features, basic scale/SLA targets, and stated a clear v1 scope before designing",
          "example": "We need feed read/write, ~10M DAU, p95 < 300ms; I''ll leave auth and billing out of scope."
        },
        "4": {
          "description": "Separated in-scope vs. out-of-scope, identified key workload drivers, and ran capacity math only where it informs a design choice",
          "example": "100:1 read/write at 100k read QPS won''t fit uncached Postgres, so we''ll cache the read path."
        },
        "5": {
          "description": "Refined ambiguous constraints early, surfaced hidden workload realities (bursts, hot-key skew, fan-out), and tied SLOs directly to system boundaries",
          "example": "Celebrity fan-out and 10x bursts—not average QPS—are the real constraint, requiring a hybrid push/pull split."
        }
      }'::jsonb
    ),
    (
      v_sys_id,
      'architecture',
      'High-Level Architecture & Data Modeling',
      2,
      true,
      '{
        "1": {
          "description": "Drew disconnected boxes or broken data flows; chose incompatible storage or omitted core APIs/schemas",
          "example": "Drops Kafka, Redis, and S3 with no arrows explaining how a write reaches a reader"
        },
        "2": {
          "description": "Built a generic diagram with vague APIs, missing keys/schemas, or premature/unjustified components",
          "example": "Says \"we''ll use NoSQL and Kafka\" without defining partition keys, query filters, or why a queue is needed"
        },
        "3": {
          "description": "Designed a logical end-to-end architecture with core APIs, sensible DB choices, and working read/write paths",
          "example": "Defines POST /feeds + GET /feeds, core tables with primary keys, and traces read/write paths"
        },
        "4": {
          "description": "Built a clean baseline HLD satisfying core APIs first, set clear service boundaries, explicit API contracts (pagination, idempotency), and indexed/partitioned schemas",
          "example": "Uses (user_id, created_at) sort keys for timeline range queries and cursor pagination before layering extras"
        },
        "5": {
          "description": "Built a right-sized HLD with zero premature complexity, documented exact design-relevant schemas/partition keys, and separated control vs. data planes where needed",
          "example": "Satisfies core endpoints cleanly, notes where async/caching will layer in during deep dives, and justifies every box and index"
        }
      }'::jsonb
    ),
    (
      v_sys_id,
      'scalability',
      'Scalability, Bottlenecks & Trade-offs',
      3,
      true,
      '{
        "1": {
          "description": "Ignored single points of failure, consistency risks, or load spikes; left the system unscalable",
          "example": "Leaves a single unsharded DB and synchronous fan-out for 100M users with no failure handling"
        },
        "2": {
          "description": "Name-dropped buzzwords (\"add Redis / Kafka / sharding\") without explaining how they work or what trade-offs they introduce",
          "example": "Says \"we''ll shard the DB and add Redis\" without naming a shard key, eviction policy, or cache invalidation strategy"
        },
        "3": {
          "description": "Identified the primary bottleneck and applied valid scaling patterns (caching, sharding, async queues) with basic reasoning",
          "example": "Fan-out on write is too slow for celebrities, so we''ll move it to an async queue worker and cache hot feeds in Redis."
        },
        "4": {
          "description": "Went deep inside 1–2 core components and explicitly named both sides of each trade-off (latency vs. consistency, write amplification, operational cost)",
          "example": "Eventual consistency cuts p99 latency, but users may see stale counts for ~2s; Redis LRU fits 100:1 reads with Postgres fallback on miss."
        },
        "5": {
          "description": "Proactively caught subtle distributed-systems failure modes (hot partitions, thundering herd, tail latency, backpressure) and designed graceful degradation without prompts",
          "example": "A celebrity key creates a hot shard—we''ll switch to hybrid pull >10k followers, add singleflight against cache stampede, and shed non-critical reads under overload."
        }
      }'::jsonb
    ),
    (
      v_sys_id,
      'communication',
      'Clear Communication',
      4,
      true,
      '{
        "1": {
          "description": "Jumped randomly across components or drew silently; interviewer had to pull every requirement and data flow out of them",
          "example": "Sketches boxes without narrating what they do or how requests flow between them"
        },
        "2": {
          "description": "Got bogged down in minor details (e.g., User table columns, auth boilerplate) before establishing HLD, or pushed back defensively when redirected",
          "example": "Spends 15 minutes detailing email/password_hash fields before drawing the core read/write path"
        },
        "3": {
          "description": "Delivered a logical top-down walkthrough (requirements → HLD → deep dives), kept the diagram readable, and adapted smoothly when redirected",
          "example": "I''ve sketched the core read/write path—where would you like me to go deeper next?"
        },
        "4": {
          "description": "Managed pacing intentionally (kept HLD concise to leave time for deep dives), narrated state changes as they drew, and proactively framed trade-offs before committing",
          "example": "I''ll skip auth details and keep the baseline HLD quick so we have 15 minutes for the feed fan-out deep dive."
        },
        "5": {
          "description": "Drove the session autonomously—identified and prioritized the 1–2 hardest components for deep dives unprompted, absorbed interviewer challenges with clear reasoning, and kept the diagram clean end-to-end",
          "example": "The two real risks here are hot celebrity keys and cache stampedes—I''ll dive into those first unless you''d prefer we start elsewhere."
        }
      }'::jsonb
    ),
    (
      v_sys_id,
      'product_system',
      'Product & System Thinking',
      5,
      true,
      '{
        "1": {
          "description": "Over-engineered irrelevant parts while ignoring core user latency, correctness, or reliability",
          "example": "Designs multi-region active-active replication for an internal tool while ignoring broken write confirmation"
        },
        "2": {
          "description": "Disconnected technical choices from user experience, or ignored infra cost, monitoring, and failure handling",
          "example": "Adds expensive always-on GPU/streaming tiers without considering cost, or has no plan if a queue consumer stalls"
        },
        "3": {
          "description": "Aligned technical choices with core user experience (latency/availability) and included basic failure handling (retries, DLQ)",
          "example": "Users care more about fast feed loads than exact like counts, so eventual consistency works; we''ll add a DLQ for failed jobs."
        },
        "4": {
          "description": "Tied consistency/availability directly to user-facing edge cases and avoided unnecessary complexity or over-engineering",
          "example": "Rather than spinning up a separate microservice, we''ll keep a modular monolith for v1 and keep writes idempotent."
        },
        "5": {
          "description": "Balanced UX, infra cost, operational burden, and product velocity—sizing storage/compute to real cost bounds and designing graceful UX fallback when dependencies fail",
          "example": "We''ll tier cold media to object storage after 30 days to cut cost, and serve cached/chronological feeds if ranking times out."
        }
      }'::jsonb
    )
  ON CONFLICT (interview_type_id, criterion_key) DO UPDATE SET
    label = EXCLUDED.label,
    display_order = EXCLUDED.display_order,
    is_active = EXCLUDED.is_active,
    scale_descriptions = EXCLUDED.scale_descriptions;

  -- Deactivate any legacy criteria on `system_design` not in the 5 updated keys
  UPDATE public.rubric_criteria
  SET is_active = false
  WHERE interview_type_id = v_sys_id
    AND criterion_key NOT IN (
      'requirements',
      'architecture',
      'scalability',
      'communication',
      'product_system'
    );

  SELECT COUNT(*) INTO v_active_count
  FROM public.rubric_criteria
  WHERE interview_type_id = v_sys_id
    AND is_active = true;

  IF v_active_count != 5 THEN
    RAISE EXCEPTION 'MIGRATION VERIFICATION FAILED: expected 5 active system_design criteria, found %', v_active_count;
  END IF;
END $$;
