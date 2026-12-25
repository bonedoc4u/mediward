-- check-rebuilt-database.sql
--
-- Run against a database built from scratch out of supabase/migrations/
-- (CI: .github/workflows/db-rebuild.yml; locally: `supabase db start`, then
-- psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f this file).
-- Never run it against production; it only reads, but it is meant for
-- throwaway databases.
--
-- It stops with an error if the rebuilt database is less safe than
-- production is known to be (SEC-03 / OPS-01, 14 Nov 2026).

\set ON_ERROR_STOP on

DO $check$
DECLARE
  bad text;
BEGIN
  -- 1. Every app table has row-level security switched on.
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Tables without row-level security: %', bad;
  END IF;

  -- 2. Signed-out callers (anon) can call no app function directly.
  --    Trigger functions are excluded: they cannot be called on their own.
  SELECT string_agg(p.proname, ', ') INTO bad
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prorettype <> 'trigger'::regtype
    AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Functions anon can execute: %', bad;
  END IF;

  -- 3. No access rule on an app table is written for anon.
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO bad
  FROM pg_policies
  WHERE schemaname = 'public' AND 'anon' = ANY (roles);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Access rules for anon: %', bad;
  END IF;

  -- 4. Nobody can write to the audit log directly (SEC-05).
  SELECT string_agg(policyname, ', ') INTO bad
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'audit_log' AND cmd IN ('INSERT', 'ALL');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit_log write rules: %', bad;
  END IF;

  -- 5. Scan images: the radiology bucket is private and limits type and size.
  --    Everyone may open their own hospital's files; adding and deleting also
  --    needs the role; nobody may replace a file (SEC-107).
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'radiology' AND NOT public
                   AND file_size_limit = 10485760 AND cardinality(allowed_mime_types) > 0) THEN
    RAISE EXCEPTION 'radiology bucket missing, public or without limits';
  END IF;
  SELECT string_agg(cmd, ', ' ORDER BY cmd) INTO bad
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%hospital_id%'
    AND (cmd = 'SELECT' OR (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%investigations:write%');
  IF bad IS DISTINCT FROM 'DELETE, INSERT, SELECT'
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects') <> 3 THEN
    RAISE EXCEPTION 'radiology storage rules are not the expected three (found: %)', bad;
  END IF;

  -- 6. Live updates never send deletion events: Supabase cannot apply
  --    access rules to them (OPS-03; on dev they leaked other hospitals'
  --    IP numbers). Every table sent live has row-level security.
  IF EXISTS (SELECT 1 FROM pg_publication
             WHERE pubname = 'supabase_realtime' AND (pubdelete OR pubtruncate)) THEN
    RAISE EXCEPTION 'supabase_realtime sends delete or truncate events';
  END IF;
  SELECT string_agg(pt.tablename, ', ') INTO bad
  FROM pg_publication_tables pt
  JOIN pg_class c ON c.relname = pt.tablename
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = pt.schemaname
  WHERE pt.pubname = 'supabase_realtime' AND NOT c.relrowsecurity;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Live-update tables without row-level security: %', bad;
  END IF;

  -- 7. A test can be repeated on the same day (audit F8): labs has no
  --    unique rule besides its own id, and has the sample time.
  SELECT string_agg(conname, ', ') INTO bad
  FROM pg_constraint
  WHERE conrelid = 'public.labs'::regclass AND contype = 'u';
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'labs would refuse a repeat test: %', bad;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'labs' AND column_name = 'sample_time') THEN
    RAISE EXCEPTION 'labs.sample_time is missing';
  END IF;

  -- 8. "No known allergies" is its own answer (audit F6): it starts as
  --    "not recorded" and cannot stand beside a listed allergy.
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'patients'
                   AND column_name = 'no_known_allergies'
                   AND is_nullable = 'NO' AND column_default = 'false') THEN
    RAISE EXCEPTION 'patients.no_known_allergies is missing or does not start as false';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.patients'::regclass
                   AND tgname = 't_patients_allergy_answer' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'the rule that a listed allergy clears no_known_allergies is missing';
  END IF;

  -- 9. Every table keeps a history of its changes (SEC-106, DATA-209), or is
  --    left out here on purpose: the two logs themselves, accepted terms
  --    (only ever added) and the public status page.
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    AND c.relname NOT IN ('change_history', 'audit_log', 'compliance_acceptances', 'status_incidents')
    AND NOT EXISTS (SELECT 1 FROM pg_trigger t
                    WHERE t.tgrelid = c.oid AND t.tgname = 'zz_record_change' AND t.tgenabled = 'O');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Tables whose changes leave no history: %', bad;
  END IF;

  -- 10. Through the API both logs can only be read.
  SELECT string_agg(DISTINCT grantee || ' ' || privilege_type || ' ' || table_name, ', ') INTO bad
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public' AND privilege_type <> 'SELECT'
    AND (table_name = 'change_history' AND grantee IN ('anon', 'authenticated', 'service_role')
      OR table_name = 'audit_log' AND grantee IN ('anon', 'authenticated'));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'The history can be changed: %', bad;
  END IF;

  RAISE NOTICE 'Rebuilt database checks passed.';
END
$check$;
