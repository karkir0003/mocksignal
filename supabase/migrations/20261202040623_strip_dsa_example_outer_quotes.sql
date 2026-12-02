-- Strip outer wrapping double quotes from DSA rubric_criteria scale_descriptions "example" values
-- so the UI quote wrapper does not render double-nested quotes (""..."").
DO $$
DECLARE
  v_dsa_id uuid;
  v_criterion RECORD;
  v_level text;
  v_scale jsonb;
  v_example text;
  v_cleaned text;
  v_updated_scales jsonb;
  v_changed boolean;
  v_remaining_count int;
BEGIN
  SELECT id INTO v_dsa_id
  FROM public.interview_types
  WHERE slug = 'dsa';

  IF v_dsa_id IS NULL THEN
    RAISE EXCEPTION 'MIGRATION ABORTED: Interview type with slug "dsa" not found';
  END IF;

  FOR v_criterion IN
    SELECT id, scale_descriptions
    FROM public.rubric_criteria
    WHERE interview_type_id = v_dsa_id
  LOOP
    v_updated_scales := COALESCE(v_criterion.scale_descriptions, '{}'::jsonb);
    v_changed := false;

    FOR v_level IN SELECT unnest(ARRAY['1', '2', '3', '4', '5'])
    LOOP
      v_scale := v_updated_scales -> v_level;

      IF jsonb_typeof(v_scale) = 'object' AND (v_scale ? 'example') THEN
        v_example := trim(v_scale ->> 'example');

        IF v_example ~ '^["“][^"”]+["”]$' THEN
          v_cleaned := trim(regexp_replace(v_example, '^["“]([^"”]+)["”]$', '\1'));
          v_updated_scales := jsonb_set(
            v_updated_scales,
            ARRAY[v_level, 'example'],
            to_jsonb(v_cleaned),
            true
          );
          v_changed := true;
        END IF;
      END IF;
    END LOOP;

    IF v_changed THEN
      UPDATE public.rubric_criteria
      SET scale_descriptions = v_updated_scales
      WHERE id = v_criterion.id;
    END IF;
  END LOOP;

  -- Self-verifying assertion: zero DSA rubric levels should have outer wrapping quotes in example
  SELECT COUNT(*) INTO v_remaining_count
  FROM public.rubric_criteria rc,
       jsonb_each(rc.scale_descriptions) AS lvl(key, val)
  WHERE rc.interview_type_id = v_dsa_id
    AND jsonb_typeof(lvl.val) = 'object'
    AND trim(COALESCE(lvl.val ->> 'example', '')) ~ '^["“][^"”]+["”]$';

  IF v_remaining_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION VERIFICATION FAILED: % DSA rubric level(s) still have outer-quoted examples', v_remaining_count;
  END IF;
END $$;
