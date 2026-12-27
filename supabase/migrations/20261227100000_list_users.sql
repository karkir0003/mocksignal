-- Lets admins find users and see who is waiting for review (#160).
-- A function is needed because verified emails and account names live in auth.users, which the API cannot read.
CREATE OR REPLACE FUNCTION public.list_users(
  p_filter text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_limit  int DEFAULT 50,
  p_offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := lower(trim(COALESCE(p_search, '')));
  v_users  jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: only admins can list users' USING ERRCODE = '42501';
  END IF;

  IF p_filter IS NULL OR p_filter NOT IN ('all', 'pending', 'interviewers', 'denied') THEN
    RAISE EXCEPTION 'Invalid filter' USING ERRCODE = '22023';
  END IF;

  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Invalid page' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC, page.id), '[]'::jsonb) INTO v_users
  FROM (
    SELECT p.id, p.email, n.name, p.role, p.created_at,
      u.email_confirmed_at IS NOT NULL AS email_verified,
      CASE WHEN i.id IS NOT NULL THEN to_jsonb(i) END AS interviewer
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    LEFT JOIN public.interviewers i ON i.user_id = p.id
    LEFT JOIN public.candidates c ON c.email = p.email
    -- The account name, or else the name on their scorecards
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''), c.full_name) AS name
    ) n
    WHERE (p_filter = 'all'
        OR (p_filter = 'pending' AND i.status = 'pending')
        OR (p_filter = 'interviewers' AND p.role = 'interviewer')
        OR (p_filter = 'denied' AND i.status IN ('denied', 'revoked')))
      AND (v_search = '' OR strpos(lower(concat_ws(' ', p.email, n.name)), v_search) > 0)
    ORDER BY p.created_at DESC, p.id
    -- One extra row shows whether there is another page
    LIMIT p_limit + 1 OFFSET p_offset
  ) page;

  RETURN jsonb_build_object(
    'users', CASE WHEN jsonb_array_length(v_users) > p_limit THEN v_users - p_limit ELSE v_users END,
    'has_more', jsonb_array_length(v_users) > p_limit,
    'pending_count', (SELECT count(*) FROM public.interviewers WHERE status = 'pending')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_users(text, text, int, int) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.list_users(text, text, int, int) TO authenticated;
