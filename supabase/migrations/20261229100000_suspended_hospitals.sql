-- Suspending a hospital really stops its access (audit SEC-110).
--
-- hospitals.status was only a label: no rule, function or login looked at it,
-- so staff of a suspended hospital could still read and write everything.
--
-- Access now needs status = 'active'. 'suspended', 'pending' and 'rejected'
-- all mean no access. trial_ends_at is deliberately NOT looked at: an active
-- hospital keeps working after its trial date.
--
-- A superadmin is never blocked, or nobody could make a hospital active again.
-- Nothing is deleted: with status = 'active' everything is back.
--
-- Safe to re-run. Rollback: recreate the first two functions from
-- 20261115000000_baseline_production.sql and the third from
-- 20261228100000_removed_staff_logins.sql.

-- ── 1. "Which hospital am I in?" — nearly every rule asks this ─────────────
CREATE OR REPLACE FUNCTION public.get_my_hospital_id()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hospital_id UUID;
  v_viewing     TEXT;
BEGIN
  BEGIN
    v_viewing := current_setting('app.viewing_hospital_id', true);
  EXCEPTION WHEN OTHERS THEN
    v_viewing := NULL;
  END;

  -- Only superadmin may activate the cross-tenant viewing override.
  IF v_viewing IS NOT NULL AND v_viewing != '' AND public.is_superadmin() THEN
    RETURN v_viewing::UUID;
  END IF;

  SELECT a.hospital_id INTO v_hospital_id
  FROM public.app_users a
  LEFT JOIN public.hospitals h ON h.id = a.hospital_id
  WHERE a.id = auth.uid()
    AND (h.status = 'active' OR a.role = 'superadmin');

  RETURN v_hospital_id;
END;
$$;

-- ── 2. "May I do this?" — also asked by the slip scanner on its own ────────
CREATE OR REPLACE FUNCTION public.current_user_can(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.role_has_permission(
    (SELECT a.role
     FROM public.app_users a
     LEFT JOIN public.hospitals h ON h.id = a.hospital_id
     WHERE a.id = auth.uid()
       AND (h.status = 'active' OR a.role = 'superadmin')),
    p_permission
  )
$$;

-- ── 3. The app asks why nothing works any more ─────────────────────────────
-- 'suspended' is new. An app from before this change ignores it.
CREATE OR REPLACE FUNCTION public.my_staff_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    ELSE COALESCE(
      (SELECT CASE WHEN h.status <> 'active' AND a.role <> 'superadmin' THEN 'suspended' ELSE 'staff' END
       FROM public.app_users a
       LEFT JOIN public.hospitals h ON h.id = a.hospital_id
       WHERE a.id = auth.uid()),
      'removed')
  END;
$$;
