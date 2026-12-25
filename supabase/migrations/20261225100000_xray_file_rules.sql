-- ============================================================================
-- Who may add, replace and delete X-ray files (audit SEC-107, SEC-122;
-- 25 Dec 2026).
--
-- The rows in public.imaging check the user's role, but the files themselves
-- only checked the hospital: an attending, who may only write rounds, could
-- replace or permanently delete every scan by calling the server directly.
-- The type and 10 MB limits were in the app only.
--
-- 1. Adding and deleting a file needs 'investigations:write', like the rows.
-- 2. Nobody can replace or move a file: there is no update rule any more.
--    The app gives every upload a new name, so it never needs one.
-- 3. The bucket takes the file types the app takes (services/storageService.ts;
--    a test keeps the two equal), up to 10 MB each.
--
-- Unchanged: who may open a file (own hospital), and the files already stored.
-- The limits apply to new uploads only. They also apply to the service key, so
-- a restore has to lift them while it puts files back (scripts/backup).
--
-- The app needs no change. Safe to re-run.
--
-- Rollback:
--   UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL
--   WHERE id = 'radiology';
--   then recreate the delete, insert and update rules from
--   20261115000000_baseline_production.sql (section "Storage").
-- ============================================================================

-- Give up quickly rather than block uploads if the table is busy.
SET lock_timeout = '5s';

DO $xray$
BEGIN
  DROP POLICY IF EXISTS "radiology_hospital_insert" ON storage.objects;
  CREATE POLICY "radiology_hospital_insert" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = 'radiology'
      AND (storage.foldername(name))[1] = (SELECT public.get_my_hospital_id())::text
      AND (SELECT public.current_user_can('investigations:write'))
    );

  DROP POLICY IF EXISTS "radiology_hospital_delete" ON storage.objects;
  CREATE POLICY "radiology_hospital_delete" ON storage.objects FOR DELETE TO authenticated
    USING (
      bucket_id = 'radiology'
      AND (storage.foldername(name))[1] = (SELECT public.get_my_hospital_id())::text
      AND (SELECT public.current_user_can('investigations:write'))
    );

  DROP POLICY IF EXISTS "radiology_hospital_update" ON storage.objects;

  UPDATE storage.buckets
  SET file_size_limit = 10485760, -- 10 MB
      allowed_mime_types = ARRAY[
        'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf'
      ]
  WHERE id = 'radiology';
END
$xray$;

RESET lock_timeout;
