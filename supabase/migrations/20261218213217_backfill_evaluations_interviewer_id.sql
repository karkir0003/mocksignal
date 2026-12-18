DO $$
DECLARE
  v_admin_id uuid;
  v_admin_count int;
BEGIN
  SELECT count(*)
  INTO v_admin_count
  FROM public.profiles
  WHERE role = 'admin'
    AND email NOT LIKE '%.local';

  IF v_admin_count = 1 THEN
    SELECT id
    INTO v_admin_id
    FROM public.profiles
    WHERE role = 'admin'
      AND email NOT LIKE '%.local';

    UPDATE public.evaluations
    SET interviewer_id = v_admin_id
    WHERE interviewer_id IS NULL;
  END IF;
END $$;