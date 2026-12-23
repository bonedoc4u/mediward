-- ============================================================================
-- Several results of the same test on one day (audit F8 / SEC-132, 23 Dec 2026).
--
-- labs_patient_type_date_unique allowed ONE result per patient, test and day.
-- A repeat Hb after theatre was refused by the database while the phone still
-- showed it, so the older value was the only one kept.
--
-- 1. Drop that rule. Sending the same entry twice is still harmless: each
--    entry carries its own id (the primary key), made on the phone.
-- 2. Add sample_time, the clock time the sample was taken (optional), so two
--    results of one day can be put in order. Existing rows keep it empty.
--
-- No row is changed or deleted. Access rules are untouched: the new column is
-- covered by the existing hospital and role rules on labs.
-- The app version before this change keeps working (it ignores the column).
-- Safe to re-run.
--
-- Rollback: dropping the column loses the times entered. The old rule can be
-- restored only while this finds nothing:
--   SELECT patient_ip_no, type, date FROM public.labs
--   GROUP BY 1, 2, 3 HAVING count(*) > 1;
--   ALTER TABLE public.labs ADD CONSTRAINT labs_patient_type_date_unique
--     UNIQUE (patient_ip_no, type, date);
-- ============================================================================

-- Give up quickly rather than block the ward if the table is busy.
SET lock_timeout = '5s';

ALTER TABLE public.labs DROP CONSTRAINT IF EXISTS labs_patient_type_date_unique;

ALTER TABLE public.labs ADD COLUMN IF NOT EXISTS sample_time time without time zone;

COMMENT ON COLUMN public.labs.sample_time IS
  'Clock time the sample was taken (local time, optional). Orders results of the same day.';

RESET lock_timeout;
