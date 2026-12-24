-- check-two-hospitals.sql
--
-- Two made-up hospitals, real access rules: can staff of hospital A put a
-- record on hospital B's patient? (audit F1: SEC-101, SEC-102)
--
-- Run against a throwaway database built from supabase/migrations/
-- (CI: .github/workflows/db-rebuild.yml). NEVER against production.
-- Everything happens in one transaction that is rolled back at the end.
-- It stops with an error at the first thing that is not as it should be.

\set ON_ERROR_STOP on
BEGIN;

-- ── Two hospitals, a login for each role, one patient each ─────────────────
INSERT INTO public.hospitals (id, name, slug) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000000', 'FAKE HOSPITAL A', 'ci-fake-a'),
  ('bbbbbbbb-0000-4000-8000-000000000000', 'FAKE HOSPITAL B', 'ci-fake-b');

CREATE TEMP TABLE staff (id uuid, role text, hospital uuid) ON COMMIT DROP;
INSERT INTO staff
SELECT (h.c || '-0000-4000-8000-00000000000' || r.n)::uuid, r.role, (h.c || '-0000-4000-8000-000000000000')::uuid
FROM (VALUES ('aaaaaaaa'), ('bbbbbbbb')) h(c),
     (VALUES (1, 'admin'), (2, 'resident'), (3, 'house_surgeon'), (4, 'attending'), (9, 'superadmin')) r(n, role);
INSERT INTO auth.users (id, email) SELECT id, 'ci-' || id || '@example.test' FROM staff;
INSERT INTO public.app_users (id, email, name, role, hospital_id)
SELECT id, 'ci-' || id || '@example.test', 'FAKE ' || role, role, hospital FROM staff;

INSERT INTO public.patients (ip_no, name, age, gender, ward, bed, diagnosis, doa, hospital_id) VALUES
  ('ci-a', 'FAKE A', 50, 'Male', 'W', '1', 'x', '2026-12-20', 'aaaaaaaa-0000-4000-8000-000000000000'),
  ('ci-b', 'FAKE B', 50, 'Male', 'W', '1', 'x', '2026-12-20', 'bbbbbbbb-0000-4000-8000-000000000000');
INSERT INTO public.medications_prescribed (id, hospital_id, patient_ip_no, drug_name, dose, route, frequency, start_date) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000000', 'ci-a', 'Fake', '1', 'Oral', 'OD', '2026-12-20'),
  ('bbbbbbbb-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-000000000000', 'ci-b', 'Fake', '1', 'Oral', 'OD', '2026-12-20');

-- One harmless row per table: %1$L is the patient, %2$L the hospital, %3$L the prescription.
CREATE TEMP TABLE sample (tbl text, cols text, vals text) ON COMMIT DROP;
INSERT INTO sample VALUES
  ('rounds',                 'patient_ip_no, hospital_id, date, note',              '%1$L, %2$L, ''2030-01-01'', ''x'''),
  ('labs',                   'patient_ip_no, hospital_id, date, type, value',       '%1$L, %2$L, ''2030-01-01'', ''FBS'', 100'),
  ('imaging',                'patient_ip_no, hospital_id, date, type',              '%1$L, %2$L, ''2030-01-01'', ''X-Ray'''),
  ('patient_vitals',         'patient_ip_no, hospital_id, "timestamp", heart_rate', '%1$L, %2$L, now(), 80'),
  ('nursing_notes',          'patient_ip_no, hospital_id, shift, note',             '%1$L, %2$L, ''Morning'', ''x'''),
  ('medications_prescribed', 'patient_ip_no, hospital_id, drug_name, dose, route, frequency, start_date', '%1$L, %2$L, ''Fake'', ''1'', ''Oral'', ''OD'', ''2026-12-20'''),
  ('med_administrations',    'patient_ip_no, hospital_id, medication_id, status',   '%1$L, %2$L, %3$L, ''given'''),
  ('consult_requests',       'patient_ip_no, hospital_id, patient_name, requesting_dept, target_dept, clinical_question, requested_by, requested_by_name', '%1$L, %2$L, ''x'', ''x'', ''x'', ''x'', ''x'', ''x'''),
  ('handovers',              'patient_ip_no, hospital_id, shift, handing_over_by, handing_over_by_name', '%1$L, %2$L, ''night'', ''x'', ''x''');
GRANT SELECT ON staff, sample TO authenticated;

DO $check$
DECLARE
  c_a constant uuid := 'aaaaaaaa-0000-4000-8000-000000000000';
  c_b constant uuid := 'bbbbbbbb-0000-4000-8000-000000000000';
  c_drug_a constant text := 'aaaaaaaa-0000-4000-8000-0000000000d1';
  c_drug_b constant text := 'bbbbbbbb-0000-4000-8000-0000000000d1';
  s record; t record;
  v_n bigint; v_id uuid; v_sql text;
  v_refused int := 0; v_saved int := 0;
  bad text[] := '{}';
BEGIN
  -- 1. A's staff (superadmin included) put a row on B's patient, marked as
  --    A's own and then as B's. Only the superadmin may do the second.
  FOR s IN SELECT * FROM staff WHERE hospital = c_a ORDER BY role LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', s.id, 'role', 'authenticated')::text, true);
    FOR t IN SELECT * FROM sample LOOP
      FOREACH v_id IN ARRAY ARRAY[c_a, c_b] LOOP
        CONTINUE WHEN v_id = c_b AND s.role = 'superadmin';
        v_sql := format('INSERT INTO public.%I (%s) VALUES (', t.tbl, t.cols) || format(t.vals, 'ci-b', v_id, c_drug_b) || ')';
        BEGIN
          SET LOCAL ROLE authenticated;
          EXECUTE v_sql;
          RAISE EXCEPTION 'saved' USING ERRCODE = 'TWO01'; -- undoes the row
        EXCEPTION
          WHEN SQLSTATE 'TWO01' THEN
            RESET ROLE;
            bad := bad || format('%s of hospital A saved a %s row on hospital B''s patient (marked %s)',
                                 s.role, t.tbl, CASE WHEN v_id = c_a THEN 'A' ELSE 'B' END);
          -- Refused by the link or by an access rule. Any other error means
          -- the sample row itself is wrong, and stops the check.
          WHEN foreign_key_violation OR insufficient_privilege THEN
            RESET ROLE;
            v_refused := v_refused + 1;
        END;
      END LOOP;
    END LOOP;
  END LOOP;

  -- 2. Nobody can move an existing row of their own onto B's patient.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  FOR t IN SELECT * FROM sample LOOP
    SET LOCAL ROLE authenticated;
    EXECUTE format('INSERT INTO public.%I (%s) VALUES (', t.tbl, t.cols) || format(t.vals, 'ci-a', c_a, c_drug_a) || ') RETURNING id' INTO v_id;
    v_saved := v_saved + 1;
    BEGIN
      EXECUTE format('UPDATE public.%I SET patient_ip_no = %L WHERE id = %L', t.tbl, 'ci-b', v_id);
      RAISE EXCEPTION 'saved' USING ERRCODE = 'TWO01'; -- undoes the move
    EXCEPTION
      WHEN SQLSTATE 'TWO01' THEN
        bad := bad || format('a %s row was moved onto hospital B''s patient', t.tbl);
      WHEN foreign_key_violation OR insufficient_privilege THEN
        v_refused := v_refused + 1;
    END;
    RESET ROLE;
  END LOOP;

  -- 3. B's own round is not blocked by what A's staff tried through the app's
  --    save function, on the same patient and day.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000009","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.save_round('ci-b', '2030-01-02', 'x', '[]'::jsonb, 'from A');
    bad := bad || 'the superadmin of hospital A saved a round on hospital B''s patient'::text;
  EXCEPTION WHEN foreign_key_violation OR insufficient_privilege THEN v_refused := v_refused + 1;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.save_round('ci-b', '2030-01-02', 'x', '[]'::jsonb, 'from B');
    v_saved := v_saved + 1;
  EXCEPTION WHEN insufficient_privilege THEN
    bad := bad || 'hospital B''s own round was blocked'::text;
  END;

  -- 4. A blank hospital is filled in with the sender's own.
  BEGIN
    INSERT INTO public.patient_vitals (patient_ip_no, "timestamp", heart_rate) VALUES ('ci-b', now(), 81);
    INSERT INTO public.consult_requests (patient_ip_no, patient_name, requesting_dept, target_dept, clinical_question, requested_by, requested_by_name)
      VALUES ('ci-b', 'x', 'x', 'x', 'x', 'x', 'x');
    INSERT INTO public.handovers (patient_ip_no, shift, handing_over_by, handing_over_by_name) VALUES ('ci-b', 'night', 'x', 'x');
    v_saved := v_saved + 3;
  EXCEPTION WHEN not_null_violation OR insufficient_privilege THEN
    bad := bad || ('a row without a hospital was refused: ' || SQLERRM);
  END;
  RESET ROLE;

  -- 5. Exactly one link to patients per table. With two, the patient list
  --    (which loads rounds and scans through the link) fails as ambiguous.
  FOR t IN SELECT * FROM sample LOOP
    SELECT count(*) INTO v_n FROM pg_constraint
    WHERE contype = 'f' AND confrelid = 'public.patients'::regclass AND conrelid = ('public.' || t.tbl)::regclass;
    IF v_n <> 1 THEN bad := bad || format('%s has %s links to patients, not 1', t.tbl, v_n); END IF;
  END LOOP;

  -- 6. Correcting an IP number still takes the patient's records along, and
  --    erasing a patient still finds them all.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  PERFORM public.rename_patient_ip_no('ci-a', 'ci-a2');
  RESET ROLE;
  FOR t IN SELECT * FROM sample LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE patient_ip_no = %L', t.tbl, 'ci-a2') INTO v_n;
    IF v_n = 0 THEN bad := bad || format('%s rows did not follow the corrected IP number', t.tbl); END IF;
  END LOOP;
  UPDATE public.patients SET patient_status = 'Discharged' WHERE ip_no = 'ci-a2';
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.erase_patient_data('ci-a2');
  EXCEPTION WHEN undefined_function OR invalid_text_representation THEN
    bad := bad || ('erase_patient_data() failed: ' || SQLERRM);
  END;
  RESET ROLE;
  FOR t IN SELECT * FROM sample LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE patient_ip_no = %L', t.tbl, 'ci-a2') INTO v_n;
    IF v_n <> 0 THEN bad := bad || format('%s rows were left after erasing the patient', t.tbl); END IF;
  END LOOP;

  IF cardinality(bad) > 0 THEN
    RAISE EXCEPTION E'Two-hospital check failed (% problems):\n  %', cardinality(bad), array_to_string(bad, E'\n  ');
  END IF;
  RAISE NOTICE 'Two-hospital check passed: % crossings refused, % own records saved.', v_refused, v_saved;
END
$check$;

ROLLBACK;
