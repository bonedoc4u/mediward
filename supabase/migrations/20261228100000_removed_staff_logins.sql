-- Removing a staff member closes their login (audit follow-up to SEC-109).
--
-- "Remove user" deleted only the staff row. The login and its open sessions
-- stayed: no patient data (every rule needs the staff row), but still a way in
-- to anything that only checks for a login.
--
-- Logins are blocked, not deleted: the history keeps who did what, and the
-- person can be added again (see admin-create-user).

-- ── 1. From now on: with the staff row goes the way in ─────────────────────
CREATE OR REPLACE FUNCTION public.close_login_of_removed_staff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Not 'infinity': the login service cannot read that value.
  UPDATE auth.users SET banned_until = now() + interval '100 years' WHERE id = OLD.id;
  DELETE FROM auth.refresh_tokens WHERE user_id = OLD.id::text;
  DELETE FROM auth.sessions WHERE user_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.close_login_of_removed_staff() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS t_close_login_of_removed_staff ON public.app_users;
CREATE TRIGGER t_close_login_of_removed_staff
  AFTER DELETE ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION public.close_login_of_removed_staff();

-- ── 2. Adding someone again: which login may be opened again ───────────────
-- Only a login without a staff row, last used in this same hospital. The
-- hospital is written by t_sync_role_to_jwt; a user cannot change it.
CREATE OR REPLACE FUNCTION public.removed_staff_login(p_email text, p_hospital_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id
  FROM auth.users u
  WHERE lower(u.email) = lower(trim(p_email))
    AND u.raw_app_meta_data->>'hospital_id' = p_hospital_id::text
    AND NOT EXISTS (
      SELECT 1 FROM public.app_users a WHERE a.id = u.id OR lower(a.email) = lower(u.email)
    )
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.removed_staff_login(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.removed_staff_login(text, uuid) TO service_role;

-- ── 3. The app asks: am I still staff? ─────────────────────────────────────
-- 'removed' is said only to a real login without a staff row. An empty list
-- would not do: a request without a login sees an empty list as well.
CREATE OR REPLACE FUNCTION public.my_staff_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.app_users a WHERE a.id = auth.uid()) THEN 'staff'
    ELSE 'removed'
  END;
$$;
REVOKE ALL ON FUNCTION public.my_staff_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_staff_status() TO authenticated;

-- ── 4. The logins left open until now ──────────────────────────────────────
UPDATE auth.users u SET banned_until = now() + interval '100 years'
WHERE NOT EXISTS (SELECT 1 FROM public.app_users a WHERE a.id = u.id);
DELETE FROM auth.refresh_tokens t
WHERE NOT EXISTS (SELECT 1 FROM public.app_users a WHERE a.id::text = t.user_id);
DELETE FROM auth.sessions s
WHERE NOT EXISTS (SELECT 1 FROM public.app_users a WHERE a.id = s.user_id);

