-- supabase/seed.sql
-- Clearly fake data for a THROWAWAY local database (CI browser tests, local
-- checks). No real patients: every name says "E2E" and every IP number
-- starts with TEST-E2E-.
--
-- Rewritten 11 Dec 2026 for the baseline schema (the old file used roles and
-- columns that no longer exist). Still switched off in supabase/config.toml
-- ([db.seed] enabled = false) so `supabase start` behaves as before; the
-- E2E workflow loads it explicitly with psql.
--
-- It holds NO emails or passwords. Load it AFTER creating the test login
-- through the local Auth admin API with id e2e00000-0000-4000-8000-000000000001
-- (see .github/workflows/e2e.yml); the app_users row copies its email from
-- auth.users. Safe to run twice.

-- ─── Never on a real project ───────────────────────────────────────────────
-- A local Supabase database is called "postgres" and has no real users;
-- refuse to run anywhere that has more than a handful of logins.
DO $$
BEGIN
  IF (SELECT count(*) FROM auth.users) > 10 THEN
    RAISE EXCEPTION 'SAFETY: seed.sql is for a throwaway local database only (found % logins)',
      (SELECT count(*) FROM auth.users);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'e2e00000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'Create the E2E test login (id e2e00000-0000-4000-8000-000000000001) before loading seed.sql';
  END IF;
END $$;

BEGIN;

-- ─── Fake hospital ─────────────────────────────────────────────────────────
INSERT INTO public.hospitals (id, name, slug, plan, status, department)
VALUES ('e2e00000-0000-4000-8000-0000000000a1', 'E2E TEST HOSPITAL (fake data)', 'e2e-test',
        'pro', 'active', 'Orthopaedics')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.hospital_config (id, hospital_id, hospital_name, department, units)
VALUES ('e2e00000-0000-4000-8000-0000000000c1', 'e2e00000-0000-4000-8000-0000000000a1',
        'E2E TEST HOSPITAL (fake data)', 'DEPARTMENT OF ORTHOPAEDICS', '["OR1", "OR2"]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.ward_config (id, hospital_id, name, sort_order, is_icu, unit)
VALUES
  ('e2e00000-0000-4000-8000-0000000000b1', 'e2e00000-0000-4000-8000-0000000000a1', 'E2E Ward A', 1, false, '{OR1,OR2}'),
  ('e2e00000-0000-4000-8000-0000000000b2', 'e2e00000-0000-4000-8000-0000000000a1', 'E2E ICU',    2, true,  '{OR1,OR2}')
ON CONFLICT (id) DO NOTHING;

-- ─── The test login's profile (resident in unit OR1) ───────────────────────
INSERT INTO public.app_users (id, email, name, role, unit, hospital_id)
SELECT u.id, u.email, 'Dr E2E Resident (fake)', 'resident', 'OR1',
       'e2e00000-0000-4000-8000-0000000000a1'
FROM auth.users u
WHERE u.id = 'e2e00000-0000-4000-8000-000000000001'
ON CONFLICT (id) DO NOTHING;

-- ─── Fake patients ─────────────────────────────────────────────────────────
INSERT INTO public.patients (ip_no, name, age, gender, ward, bed, unit, hospital_id,
                             diagnosis, doa, pac_status, patient_status)
VALUES
  ('TEST-E2E-001', 'E2E Patient One',   45, 'Male',   'E2E Ward A', 'A1', 'OR1', 'e2e00000-0000-4000-8000-0000000000a1',
   'Closed tibial shaft fracture (fake)', to_char(current_date - 3, 'YYYY-MM-DD'), 'PAC Fit',     'Fit'),
  ('TEST-E2E-002', 'E2E Patient Two',   62, 'Female', 'E2E Ward A', 'A2', 'OR1', 'e2e00000-0000-4000-8000-0000000000a1',
   'Osteoarthritis knee, awaiting TKR (fake)', to_char(current_date - 1, 'YYYY-MM-DD'), 'PAC Pending', 'Fit'),
  ('TEST-E2E-003', 'E2E Patient Three', 38, 'Male',   'E2E ICU',    'I1', 'OR1', 'e2e00000-0000-4000-8000-0000000000a1',
   'Intertrochanteric fracture (fake)', to_char(current_date, 'YYYY-MM-DD'), 'PAC Review',  'Review'),
  -- Another unit in the same ward: the test resident (OR1) does not see this one.
  ('TEST-E2E-004', 'E2E Patient Four',  70, 'Female', 'E2E Ward A', 'A7', 'OR2', 'e2e00000-0000-4000-8000-0000000000a1',
   'Colles fracture (fake)', to_char(current_date, 'YYYY-MM-DD'), 'PAC Pending', 'Fit')
ON CONFLICT DO NOTHING;

-- A left fracture, for the side of operation on the OT list.
UPDATE public.patients SET fractures = '[{"id": "e2e-f1", "region": "intertrochanteric", "side": "left", "classifications": []}]'
WHERE ip_no = 'TEST-E2E-003' AND hospital_id = 'e2e00000-0000-4000-8000-0000000000a1';

COMMIT;

-- Fail loudly if the profile did not land (e.g. the login was missing).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = 'e2e00000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'E2E test profile was not created';
  END IF;
END $$;
