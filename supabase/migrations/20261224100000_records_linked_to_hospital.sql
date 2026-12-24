-- ============================================================================
-- A record belongs to a patient AND that patient's hospital (audit F1:
-- SEC-101, SEC-102; 24 Dec 2026).
--
-- Every clinical row carries an IP number and a hospital, but nothing checked
-- that the two belong together. Staff at hospital A could add vitals, nursing
-- notes or "drug given" records to hospital B's patient, and B saw them as its
-- own. A round stamped with the wrong hospital was hidden from B and blocked
-- B's own note for that patient that day.
--
-- 1. Stops, changing nothing, if a row already sits under the wrong hospital:
--    a person has to look at those.
-- 2. hospital_id becomes required on patient_vitals, consult_requests and
--    handovers. A blank one is filled from the patient (old rows) or from the
--    signed-in user (new rows, like labs and rounds already do).
-- 3. The link to patients becomes (patient_ip_no, hospital_id). It REPLACES
--    the old one: with two links the app's patient list, which loads rounds
--    and scans through them, would fail as ambiguous. The names stay the same:
--    the app recognises a refused save by them (utils/saveConflict.ts).
-- 4. The access rules on vitals, nursing notes and drug records lose "or the
--    patient is ours". Your hospital's rows only; a superadmin sees all.
-- 5. erase_patient_data() finds linked rows through these links, so it must
--    not mistake hospital_id for an IP number. Two lines differ from before.
--
-- The rule "one round per patient per day" needs no hospital: a patient has
-- one hospital, and now so do all of that patient's rounds.
--
-- The app version before this change keeps working. Safe to re-run.
--
-- Rollback: for each table in step 3, put the old link back:
--   ALTER TABLE public.<t> DROP CONSTRAINT <t>_patient_ip_no_fkey,
--     ADD CONSTRAINT <t>_patient_ip_no_fkey FOREIGN KEY (patient_ip_no)
--     REFERENCES public.patients(ip_no) ON UPDATE CASCADE ON DELETE CASCADE;
-- The other steps can stay.
-- ============================================================================

-- Give up quickly rather than block the ward if a table is busy.
SET lock_timeout = '5s';

-- One block, so it either all happens or none of it does.
DO $migration$
DECLARE
  t     text;
  v_bad bigint;
  c_own  constant text := '(hospital_id = public.get_my_hospital_id() OR public.is_superadmin())';
  c_can  constant text := '(SELECT public.current_user_can(''charting:write''))';
BEGIN
  -- ── 1. Nothing may already sit under the wrong hospital ──────────────────
  FOREACH t IN ARRAY ARRAY['rounds', 'labs', 'imaging', 'patient_vitals', 'nursing_notes',
    'medications_prescribed', 'med_administrations', 'consult_requests', 'handovers'] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I c JOIN public.patients p ON p.ip_no = c.patient_ip_no
                    WHERE c.hospital_id <> p.hospital_id', t) INTO v_bad;
    IF v_bad > 0 THEN
      RAISE EXCEPTION '% row(s) in % belong to another hospital than their patient. Nothing was changed.', v_bad, t;
    END IF;
  END LOOP;

  -- ── 2. The hospital is required, and filled in when missing ──────────────
  FOREACH t IN ARRAY ARRAY['patient_vitals', 'consult_requests', 'handovers'] LOOP
    EXECUTE format('UPDATE public.%I c SET hospital_id = p.hospital_id FROM public.patients p
                    WHERE p.ip_no = c.patient_ip_no AND c.hospital_id IS NULL', t);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN hospital_id SET NOT NULL', t);
    EXECUTE format('CREATE OR REPLACE TRIGGER %I BEFORE INSERT ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.auto_set_hospital_id()', 't_' || t || '_hid', t);
  END LOOP;

  -- ── 3. Patient and hospital, linked together ─────────────────────────────
  FOREACH t IN ARRAY ARRAY['rounds', 'labs', 'imaging', 'patient_vitals', 'nursing_notes',
    'medications_prescribed', 'med_administrations', 'consult_requests', 'handovers'] LOOP
    EXECUTE format('ALTER TABLE public.%1$I DROP CONSTRAINT IF EXISTS %2$I,
                    ADD CONSTRAINT %2$I FOREIGN KEY (patient_ip_no, hospital_id)
                    REFERENCES public.patients (ip_no, hospital_id) ON UPDATE CASCADE ON DELETE CASCADE',
                   t, t || '_patient_ip_no_fkey');
  END LOOP;

  -- ── 4. Access rules: your own hospital's rows ────────────────────────────
  FOREACH t IN ARRAY ARRAY['patient_vitals', 'nursing_notes', 'med_administrations'] LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', t || '_read', t, c_own);
    EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s AND %s)', t || '_insert_by_role', t, c_own, c_can);
    EXECUTE format('ALTER POLICY %1$I ON public.%2$I USING (%3$s AND %4$s) WITH CHECK (%3$s AND %4$s)',
                   t || '_update_by_role', t, c_own, c_can);
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s AND %s)', t || '_delete_by_role', t, c_own, c_can);
  END LOOP;
END
$migration$;

-- ── 5. Erasing a patient: follow the IP number, not the hospital ───────────
CREATE OR REPLACE FUNCTION public.erase_patient_data(p_ip_no text, p_dry_run boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Columns of the patient row that stay exactly as they are.
  c_keep constant text[] := ARRAY[
    'ip_no', 'hospital_id', 'ward', 'unit', 'doa', 'dod', 'gender',
    'patient_status', 'pac_status', 'specialty',
    'created_at', 'updated_at', 'version', 'deleted_at', 'archived_at'
  ];
  -- Required columns with no default: they get a fixed, empty-looking value.
  c_fixed constant text[] := ARRAY['name', 'age', 'bed', 'diagnosis'];
  -- A current inpatient. Erasing their chart mid-admission would be unsafe.
  c_inpatient constant text[] := ARRAY['Fit', 'Review', 'Critical', 'Discharge Ready'];

  v_uid      uuid := auth.uid();
  v_patient  public.patients%ROWTYPE;
  v_removed  jsonb := '{}'::jsonb;
  v_total    bigint := 0;
  v_n        bigint;
  v_set      text;
  v_where    text;
  v_user     text;
  v_images   jsonb := '[]'::jsonb;
  r          record;
BEGIN
  -- ── 1. Checks ────────────────────────────────────────────────────────────
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'ROLE_FORBIDDEN: sign in to erase patient data' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'ROLE_FORBIDDEN: only an admin can erase patient data' USING ERRCODE = '42501';
  END IF;

  -- Locks the row until the function ends, so nothing is saved in between.
  SELECT * INTO v_patient
  FROM public.patients
  WHERE ip_no = btrim(p_ip_no)
    AND (hospital_id = public.get_my_hospital_id() OR public.is_superadmin())
  FOR UPDATE;

  IF NOT FOUND THEN
    -- P0001, not P0002: the API answers P0001 with "400 bad request" and
    -- P0002 with "500 server error", which would look like a crash.
    RAISE EXCEPTION 'PATIENT_NOT_FOUND: no patient with IP number % in this hospital', btrim(p_ip_no)
      USING ERRCODE = 'P0001';
  END IF;

  IF v_patient.deleted_at IS NULL AND v_patient.patient_status = ANY (c_inpatient) THEN
    RAISE EXCEPTION 'PATIENT_STILL_ADMITTED: % is a current inpatient (status %). Discharge the patient first.',
      v_patient.ip_no, v_patient.patient_status
      USING ERRCODE = 'P0001';
  END IF;

  -- Image files that belong to the patient (for the app to remove from
  -- storage): the imaging table, and the old in-row list some records have.
  IF to_regclass('public.imaging') IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(DISTINCT i.image_url), '[]'::jsonb) INTO v_images
    FROM public.imaging i
    WHERE i.patient_ip_no = v_patient.ip_no AND COALESCE(i.image_url, '') <> '';
  END IF;
  IF jsonb_typeof(v_patient.investigations) = 'array' THEN
    SELECT v_images || COALESCE(jsonb_agg(DISTINCT u.url), '[]'::jsonb) INTO v_images
    FROM (
      SELECT COALESCE(e ->> 'imageUrl', e ->> 'image_url') AS url
      FROM jsonb_array_elements(v_patient.investigations) AS e
    ) u
    WHERE COALESCE(u.url, '') <> '';
  END IF;

  -- ── 2. Linked rows ───────────────────────────────────────────────────────
  FOR r IN
    SELECT c.relname AS tbl,
           a.attname AS col,
           EXISTS (
             SELECT 1 FROM pg_constraint k
             WHERE k.contype = 'f' AND k.conrelid = c.oid
               AND k.confrelid = 'public.patients'::regclass
               AND a.attnum = ANY (k.conkey) AND a.attname <> 'hospital_id'
           ) AS has_fk,
           EXISTS (
             SELECT 1 FROM pg_attribute h
             WHERE h.attrelid = c.oid AND h.attname = 'hospital_id' AND NOT h.attisdropped
           ) AS has_hospital
    FROM pg_attribute a
    JOIN pg_class c     ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname <> 'patients'
      AND a.attnum > 0 AND NOT a.attisdropped
      AND (
        a.attname = 'patient_ip_no'
        OR EXISTS (
          SELECT 1 FROM pg_constraint k
          WHERE k.contype = 'f' AND k.conrelid = c.oid
            AND k.confrelid = 'public.patients'::regclass
            AND a.attnum = ANY (k.conkey) AND a.attname <> 'hospital_id'
        )
      )
    ORDER BY c.relname, a.attname
  LOOP
    -- With a foreign key the database guarantees the row belongs to this
    -- patient. Without one (a plain text column) stay inside the hospital.
    v_where := format('%I = $1', r.col)
      || CASE WHEN r.has_fk OR NOT r.has_hospital THEN '' ELSE ' AND hospital_id = $2' END;
    IF p_dry_run THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE %s', r.tbl, v_where)
        INTO v_n USING v_patient.ip_no, v_patient.hospital_id;
    ELSE
      EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING 1) SELECT count(*) FROM gone', r.tbl, v_where)
        INTO v_n USING v_patient.ip_no, v_patient.hospital_id;
    END IF;
    v_removed := v_removed || jsonb_build_object(r.tbl, COALESCE((v_removed ->> r.tbl)::bigint, 0) + v_n);
    v_total := v_total + v_n;
  END LOOP;

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'dry_run', true,
      'ip_no', v_patient.ip_no,
      'hospital_id', v_patient.hospital_id,
      'name', v_patient.name,
      'age', v_patient.age,
      'gender', v_patient.gender,
      'ward', v_patient.ward,
      'bed', v_patient.bed,
      'unit', v_patient.unit,
      'patient_status', v_patient.patient_status,
      'rows_to_remove', v_total,
      'image_urls', v_images
    );
  END IF;

  -- ── 3. The patient row ───────────────────────────────────────────────────
  -- Every column that is not kept and not fixed goes back to its default
  -- (NULL where it has none). A new required column without a default makes
  -- this fail loudly instead of leaving data behind.
  SELECT string_agg(format('%I = DEFAULT', a.attname), ', ' ORDER BY a.attnum)
  INTO v_set
  FROM pg_attribute a
  WHERE a.attrelid = 'public.patients'::regclass
    AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
    AND a.attname <> ALL (c_keep || c_fixed);

  EXECUTE 'UPDATE public.patients SET name = $1, age = 0, bed = $2, diagnosis = $3'
       || COALESCE(', ' || v_set, '')
       || ' WHERE ip_no = $4'
    USING '[REDACTED]', '', 'Personal data erased on request', v_patient.ip_no;

  -- ── 4. Audit entry ───────────────────────────────────────────────────────
  SELECT name INTO v_user FROM public.app_users WHERE id = v_uid;
  INSERT INTO public.audit_log (user_id, user_name, hospital_id, action, entity, entity_id, details)
  VALUES (
    v_uid::text, COALESCE(v_user, 'Unknown'), v_patient.hospital_id,
    'DELETE', 'patient', v_patient.ip_no,
    format('Personal data erased on request (DPDP s.13). Linked rows removed: %s.', v_total)
  );

  -- ── 5. Report ────────────────────────────────────────────────────────────
  RETURN jsonb_build_object(
    'ip_no', v_patient.ip_no,
    'erased_at', now(),
    'rows_removed', v_total,
    'removed', v_removed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.erase_patient_data(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erase_patient_data(text, boolean) TO authenticated, service_role;

-- Tell the API about the new links at once.
NOTIFY pgrst, 'reload schema';

RESET lock_timeout;
