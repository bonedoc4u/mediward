-- check-change-history.sql
--
-- Does the database keep the history of every change, and show it only to
-- that hospital's admins? (audit SEC-106, DATA-209, SEC-120)
--
-- Run against a throwaway database built from supabase/migrations/
-- (CI: .github/workflows/db-rebuild.yml). NEVER against production.
-- Everything happens in one transaction that is rolled back at the end.

\set ON_ERROR_STOP on
BEGIN;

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
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000000', 'ci-a', 'Fake', '1', 'Oral', 'OD', '2026-12-20');
INSERT INTO public.ot_lists (id, hospital_id, unit, ot_type, list_date) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-000000000000', 'U1', 'Major', '2030-01-01');

-- One row per clinical table, added, changed and deleted by a resident through
-- the real access rules. {h} is hospital A.
CREATE TEMP TABLE sample (tbl text, cols text, vals text, col text, new_value text) ON COMMIT DROP;
INSERT INTO sample VALUES
  ('rounds',                 'patient_ip_no, hospital_id, date, note',        $$'ci-a', {h}, '2030-01-01', 'old'$$, 'note', 'new'),
  ('labs',                   'patient_ip_no, hospital_id, date, type, value', $$'ci-a', {h}, '2030-01-01', 'FBS', 100$$, 'value', '101'),
  ('imaging',                'patient_ip_no, hospital_id, date, type, findings', $$'ci-a', {h}, '2030-01-01', 'X-Ray', 'old'$$, 'findings', 'new'),
  ('patient_vitals',         'patient_ip_no, hospital_id, "timestamp", heart_rate', $$'ci-a', {h}, now(), 80$$, 'heart_rate', '81'),
  ('nursing_notes',          'patient_ip_no, hospital_id, shift, note',       $$'ci-a', {h}, 'Morning', 'old'$$, 'note', 'new'),
  ('medications_prescribed', 'patient_ip_no, hospital_id, drug_name, dose, route, frequency, start_date', $$'ci-a', {h}, 'Fake', '1', 'Oral', 'OD', '2026-12-20'$$, 'dose', '2'),
  ('med_administrations',    'patient_ip_no, hospital_id, medication_id, status, notes', $$'ci-a', {h}, 'aaaaaaaa-0000-4000-8000-0000000000d1', 'given', 'old'$$, 'notes', 'new'),
  ('intake_output',          'patient_ip_no, type, category, amount_ml',      $$'ci-a', 'intake', 'Oral', 100$$, 'amount_ml', '200'),
  ('wound_care',             'patient_ip_no, wound_site',                     $$'ci-a', 'old'$$, 'wound_site', 'new'),
  ('blood_transfusion',      'patient_ip_no, blood_product, bag_no',          $$'ci-a', 'PRBC', 'old'$$, 'bag_no', 'new'),
  ('ot_list_entries',        'patient_ip_no, hospital_id, ot_list_id, sequence, category, name, age, gender, ward, unit, diagnosis',
                             $$'ci-a', {h}, 'aaaaaaaa-0000-4000-8000-0000000000e1', 1, 'Major', 'FAKE', '50', 'Male', 'W', 'U1', 'old'$$, 'diagnosis', 'new'),
  ('consult_requests',       'patient_ip_no, hospital_id, patient_name, requesting_dept, target_dept, clinical_question, requested_by, requested_by_name',
                             $$'ci-a', {h}, 'x', 'x', 'x', 'old', 'x', 'x'$$, 'clinical_question', 'new'),
  ('handovers',              'patient_ip_no, hospital_id, shift, handing_over_by, handing_over_by_name, situation', $$'ci-a', {h}, 'night', 'x', 'x', 'old'$$, 'situation', 'new');
GRANT SELECT ON staff, sample TO authenticated;

DO $check$
DECLARE
  c_a constant uuid := 'aaaaaaaa-0000-4000-8000-000000000000';
  t record; s record; e record;
  v_id text; v_n bigint; v_from bigint;
  bad text[] := '{}';
BEGIN
  -- 1. Add, change, save unchanged, delete: three entries, by the right person.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  FOR t IN SELECT * FROM sample LOOP
    SELECT COALESCE(max(id), 0) INTO v_from FROM public.change_history;
    SET LOCAL ROLE authenticated;
    EXECUTE format('INSERT INTO public.%I (%s) VALUES (%s) RETURNING id', t.tbl, t.cols, replace(t.vals, '{h}', quote_literal(c_a))) INTO v_id;
    EXECUTE format('UPDATE public.%I SET %I = %L WHERE id = %L', t.tbl, t.col, t.new_value, v_id);
    EXECUTE format('UPDATE public.%I SET %I = %L WHERE id = %L', t.tbl, t.col, t.new_value, v_id);
    EXECUTE format('DELETE FROM public.%I WHERE id = %L', t.tbl, v_id);
    RESET ROLE;
    SELECT string_agg(action, ',' ORDER BY id) AS actions, count(*) AS n,
           bool_and(user_name = 'FAKE resident' AND hospital_id = c_a AND patient_ip_no = 'ci-a' AND row_id = v_id) AS who,
           bool_and(action <> 'UPDATE' OR (changes -> t.col ->> 'to' = t.new_value AND changes -> t.col ->> 'from' <> t.new_value)) AS upd,
           bool_and(action <> 'DELETE' OR changes -> t.col ->> 'from' = t.new_value) AS del
    INTO e FROM public.change_history WHERE id > v_from AND table_name = t.tbl;
    IF e.actions IS DISTINCT FROM 'CREATE,UPDATE,DELETE' OR NOT (e.who AND e.upd AND e.del) THEN
      bad := bad || format('%s: entries %s, person/hospital/patient ok: %s, old and new ok: %s, deleted values ok: %s', t.tbl, e.actions, e.who, e.upd, e.del);
    END IF;
  END LOOP;

  -- 2. A deleted order can be read back; a refused change leaves nothing.
  UPDATE public.patients SET todos = '[{"id":"1","task":"FAKE order"}]' WHERE ip_no = 'ci-a';
  UPDATE public.patients SET todos = '[]' WHERE ip_no = 'ci-a';
  IF NOT EXISTS (SELECT 1 FROM public.change_history WHERE row_id = 'ci-a' AND action = 'UPDATE'
                 AND changes #>> '{todos,from,0,task}' = 'FAKE order' AND changes #> '{todos,to}' = '[]') THEN
    bad := bad || 'a deleted order cannot be read back'::text;
  END IF;
  SELECT count(*) INTO v_n FROM public.change_history;
  BEGIN
    UPDATE public.patients SET diagnosis = 'refused' WHERE ip_no = 'ci-a';
    RAISE EXCEPTION 'refused later' USING ERRCODE = 'HIS01';
  EXCEPTION WHEN SQLSTATE 'HIS01' THEN NULL;
  END;
  IF (SELECT count(*) FROM public.change_history) <> v_n THEN bad := bad || 'a refused change left an entry'::text; END IF;

  -- 3. Staff and settings, by the admin.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  UPDATE public.app_users SET role = 'attending' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000003';
  INSERT INTO public.ward_config (name, hospital_id) VALUES ('FAKE WARD', c_a);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.change_history WHERE table_name = 'app_users' AND user_name = 'FAKE admin' AND hospital_id = c_a
                 AND changes -> 'role' = '{"from":"house_surgeon","to":"attending"}') THEN bad := bad || 'a changed role is not recorded'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.change_history WHERE table_name = 'ward_config' AND hospital_id = c_a) THEN bad := bad || 'a new ward is not recorded'::text; END IF;
  UPDATE public.app_users SET role = 'house_surgeon' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000003';

  -- 4. Who can read, and that nobody can write. One activity-log line each.
  FOR s IN SELECT * FROM staff LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', s.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.insert_audit_event('VIEW', 'zz_check', 'x', 'x');
    FOREACH v_id IN ARRAY ARRAY['change_history', 'audit_log'] LOOP
      EXECUTE format('SELECT count(*) FILTER (WHERE hospital_id = $1), count(*) FILTER (WHERE hospital_id <> $1) FROM public.%I', v_id)
        INTO v_n, v_from USING s.hospital;
      IF (v_n > 0) <> (s.role IN ('admin', 'superadmin')) THEN bad := bad || format('%s sees %s rows of the own %s', s.role, v_n, v_id); END IF;
      IF v_from > 0 AND s.role <> 'superadmin' THEN bad := bad || format('%s sees %s rows of another hospital''s %s', s.role, v_from, v_id); END IF;
      FOREACH v_from IN ARRAY ARRAY[1, 2, 3, 4] LOOP
        BEGIN
          EXECUTE format((ARRAY['DELETE FROM public.%I', 'UPDATE public.%I SET user_name = ''x''', 'TRUNCATE public.%I',
                                'INSERT INTO public.%I (user_name, hospital_id, action) VALUES (''x'', NULL, ''CREATE'')'])[v_from], v_id);
          bad := bad || format('%s could write to %s (%s)', s.role, v_id, v_from);
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END LOOP;
    END LOOP;
    RESET ROLE;
  END LOOP;

  -- 5. A corrected IP number takes the history along, without one more entry
  --    for each of the patient's records.
  PERFORM set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SELECT max(id) INTO v_from FROM public.change_history;
  SELECT count(*) INTO v_n FROM public.change_history WHERE patient_ip_no = 'ci-a';
  SET LOCAL ROLE authenticated;
  PERFORM public.rename_patient_ip_no('ci-a', 'ci-a2');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.change_history WHERE patient_ip_no = 'ci-a')
     OR (SELECT count(*) FROM public.change_history WHERE patient_ip_no = 'ci-a2') <> v_n + 1
     OR (SELECT count(*) FROM public.change_history WHERE id > v_from) <> 1 THEN
    bad := bad || 'the history did not follow the corrected IP number'::text;
  END IF;

  -- … but a record moved to another patient is recorded.
  INSERT INTO public.patients (ip_no, name, age, gender, ward, bed, diagnosis, doa, hospital_id)
    VALUES ('ci-a3', 'FAKE A3', 50, 'Male', 'W', '3', 'x', '2026-12-20', c_a);
  UPDATE public.medications_prescribed SET patient_ip_no = 'ci-a3' WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000d1';
  IF NOT EXISTS (SELECT 1 FROM public.change_history WHERE table_name = 'medications_prescribed'
                 AND changes = '{"patient_ip_no":{"from":"ci-a2","to":"ci-a3"}}') THEN
    bad := bad || 'a record moved to another patient is not recorded'::text;
  END IF;

  -- 6. Erasing a patient erases the old values, and nobody else's.
  UPDATE public.patients SET patient_status = 'Discharged' WHERE ip_no = 'ci-a2';
  SELECT count(*) INTO v_n FROM public.change_history WHERE patient_ip_no = 'ci-b';
  SET LOCAL ROLE authenticated;
  PERFORM public.erase_patient_data('ci-a2');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.change_history WHERE patient_ip_no = 'ci-a2' OR changes::text LIKE '%FAKE A"%') THEN
    bad := bad || 'old values were left after erasing the patient'::text;
  END IF;
  IF (SELECT count(*) FROM public.change_history WHERE patient_ip_no = 'ci-b') <> v_n THEN bad := bad || 'erasing one patient touched another''s history'::text; END IF;

  -- 7. Without a history entry there is no change.
  ALTER TABLE public.change_history ADD CONSTRAINT ci_full CHECK (table_name <> 'labs') NOT VALID;
  BEGIN
    INSERT INTO public.labs (patient_ip_no, hospital_id, date, type, value) VALUES ('ci-b', 'bbbbbbbb-0000-4000-8000-000000000000', '2030-01-01', 'FBS', 100);
    bad := bad || 'a change was saved without its history'::text;
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  IF cardinality(bad) > 0 THEN
    RAISE EXCEPTION E'Change history check failed (% problems):\n  %', cardinality(bad), array_to_string(bad, E'\n  ');
  END IF;
  RAISE NOTICE 'Change history check passed: % tables.', (SELECT count(*) FROM sample);
END
$check$;

ROLLBACK;
