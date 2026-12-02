-- Enhance DSA / LeetCode rubric_criteria to improve clarity on the rubric items
DO $$
DECLARE
  v_dsa_id uuid;
BEGIN
  SELECT id INTO v_dsa_id FROM public.interview_types WHERE slug = 'dsa';

  IF v_dsa_id IS NULL THEN
    RAISE EXCEPTION 'Interview type with slug "dsa" not found';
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
      v_dsa_id,
      'optimality',
      'Optimality of solution',
      1,
      true,
      '{
        "1": {
          "description": "Missed core problem constraints or failed to produce a working brute-force approach, even with heavy hinting.",
          "example": "Writes a broken heuristic or stalls on brute force after multiple nudges."
        },
        "2": {
          "description": "Built a working brute-force solution, but could not identify the bottleneck or reach the optimal approach even with hints.",
          "example": "\"I can do this in O(n^2) with nested loops, though I am not sure how to optimize it.\""
        },
        "3": {
          "description": "Reached the optimal (or near-optimal) approach with 1-2 minor hints and handled main cases (or implemented the core optimal logic and only ran a few minutes short on final wiring).",
          "example": "Starts at O(n^2), takes a hint on sliding window, and gets core cases working."
        },
        "4": {
          "description": "Independently derived the optimal algorithm (with or without a quick brute-force baseline), handled key edge cases, and caught/fixed minor logic slips themselves.",
          "example": "\"Brute force is O(n^2), so let''s use a hash map for O(n)—I''ll also guard against empty inputs and duplicates.\""
        },
        "5": {
          "description": "Nailed the optimal invariant with zero hints, verified all edge cases with zero logical bugs, and adapted smoothly to follow-up constraint twists.",
          "example": "Compares optimal trade-offs upfront, handles tricky boundaries without prompting, and solves a follow-up constraint change cleanly."
        }
      }'::jsonb
    ),
    (
      v_dsa_id,
      'communication',
      'Clear Communication',
      2,
      true,
      '{
        "1": {
          "description": "Coded in long silences, could not explain their own logic when asked, or ignored interviewer hints.",
          "example": "Stares at the editor silently for 10+ minutes; when asked \"what does this loop do?\", struggles to answer."
        },
        "2": {
          "description": "Jumped straight into coding without clarifying constraints or stating a plan, or hopped between unformed ideas mid-implementation.",
          "example": "Starts typing immediately on an ambiguous prompt; switches from BFS to DP mid-function without explaining why."
        },
        "3": {
          "description": "Restated the problem, explained their high-level approach before coding, and responded coherently to interviewer questions and hints.",
          "example": "\"Before coding, my plan is a hash map to track seen indices in one pass—does that assumption hold?\""
        },
        "4": {
          "description": "Asked targeted clarifying questions that shaped the solution, explained trade-offs upfront, and narrated block-level intent cleanly (not line-by-line syntax) with proactive check-ins.",
          "example": "\"Since the stream may not fit in memory, sorting won''t work—I''ll use a min-heap of size k and check in after the helper.\""
        },
        "5": {
          "description": "Drove the session like a senior engineering peer—surfaced hidden ambiguities early, absorbed mid-round twists seamlessly, and traced a dry-run example aloud to prove correctness.",
          "example": "Proactively aligns on edge constraints upfront, pivots smoothly on a mid-round twist, and walks through a tricky test case line by line."
        }
      }'::jsonb
    ),
    (
      v_dsa_id,
      'ds_language',
      'Command of foundational data structures and language features',
      3,
      true,
      '{
        "1": {
          "description": "Struggled with basic syntax, misused core collections, or picked the wrong data structure for the access pattern.",
          "example": "Uses a list for repeated `in` lookups or mutates a collection while iterating over it."
        },
        "2": {
          "description": "Picked a workable data structure, but struggled to apply common language APIs even with lookup/reference (e.g., sorted with a key, heapq) or wrote tangled, bug-prone boilerplate that slowed progress.",
          "example": "Fights basic sort/heap syntax even after checking docs, or writes deeply nested manual loops."
        },
        "3": {
          "description": "Selected appropriate standard data structures (map, set, deque, heap) and wrote readable code with only minor, self-corrected syntax slips.",
          "example": "Uses a hash map + deque cleanly; fixes a small off-by-one or API name slip when pointed out or traced."
        },
        "4": {
          "description": "Used standard library primitives and language idioms fluently (defaultdict, custom comparators, slicing/streams) with clean helper functions and clear naming.",
          "example": "Writes a concise custom sort key or Counter pass cleanly without syntax friction."
        },
        "5": {
          "description": "Wrote modular, readable, zero-friction code that avoids unnecessary allocations or redundant passes and handles subtle data-structure/language mechanics cleanly.",
          "example": "Uses tuple tie-breakers in a heap, clean helper decomposition, and hashable keys/iterators with zero syntax errors."
        }
      }'::jsonb
    ),
    (
      v_dsa_id,
      'complexity',
      'Ability to analyze time and space complexity',
      4,
      true,
      '{
        "1": {
          "description": "Guessed Big-O inaccurately or could not derive time/space complexity even when walked through their own loops.",
          "example": "\"It has two loops so maybe O(n)?\" or cannot explain why recursion uses stack space."
        },
        "2": {
          "description": "Stated a loose headline Big-O, but missed hidden inner-loop costs (sorting, slicing, string copies) or omitted auxiliary/recursion space.",
          "example": "Calls a loop doing arr.sort() or string concatenation inside it \"O(n) time, O(1) space\"."
        },
        "3": {
          "description": "Accurately derived time and space complexity for their final solution, clearly defining all variables (n, k, V, E) and auxiliary/stack space.",
          "example": "\"DFS takes O(V + E) time and O(V) space for the visited set and recursion stack.\""
        },
        "4": {
          "description": "Compared complexity across multiple approaches before/after coding and justified the time vs. memory trade-off against problem constraints.",
          "example": "\"Sorting is O(n log n) time / O(1) space, whereas a hash map gives O(n) time / O(n) space—worth it here since n <= 10^5.\""
        },
        "5": {
          "description": "Gave tight amortized vs. worst-case bounds (e.g., O(n * L) key-length costs, dynamic resizing, hash collisions) and noted practical constant factors or scaling limits.",
          "example": "\"Amortized O(n * L) where L is average key length for hashing, O(n^2 * L) worst-case collisions; in practice a trie avoids hash overhead.\""
        }
      }'::jsonb
    ),
    (
      v_dsa_id,
      'product_system',
      'Product and System thinking',
      5,
      true,
      '{
        "1": {
          "description": "Treated the problem purely as an isolated puzzle; ignored malformed/empty inputs or mutated caller data dangerously.",
          "example": "Assumes non-empty, perfectly formatted input without asking; crashes on null/[] or mutates caller data."
        },
        "2": {
          "description": "Hardcoded assumptions or skipped input validation, error handling, and interface clarity until prompted.",
          "example": "Leaves magic constants inline or returns inconsistent error values without clarifying what the caller expects."
        },
        "3": {
          "description": "Clarified ambiguous behavior upfront, handled practical boundary/invalid inputs, and wrote a clean, defensive interface.",
          "example": "\"What should we return on empty input or ties? I''ll guard against None and keep the input array unmutated.\""
        },
        "4": {
          "description": "Connected the algorithm to real-world data and service constraints—parameterized rules and accounted for realistic scale, skew, or ordering issues.",
          "example": "\"For log dedup, I''ll parameterize the time window, check if timestamps can arrive out of order, and evict expired keys so memory stays bounded.\""
        },
        "5": {
          "description": "Anticipated how users/services will use and extend the algorithm—balancing practical trade-offs (e.g., accuracy vs. bounded memory, streaming scale, or concurrency) without over-building.",
          "example": "\"If log spikes hit, we can cap capacity or use a ring buffer so it won''t OOM—and keeping the dedup key/window configurable makes per-tenant rules easy to add later.\""
        }
      }'::jsonb
    )
  ON CONFLICT (interview_type_id, criterion_key) DO UPDATE SET
    label = EXCLUDED.label,
    display_order = EXCLUDED.display_order,
    is_active = EXCLUDED.is_active,
    scale_descriptions = EXCLUDED.scale_descriptions;
END $$;