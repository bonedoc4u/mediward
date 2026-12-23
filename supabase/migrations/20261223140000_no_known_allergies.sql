-- ============================================================================
-- "No known drug allergies" becomes an answer of its own (audit F6, 23 Dec 2026).
--
-- drug_allergies is only a list, and an empty list meant three things at once:
-- no allergies, nobody asked, or an entry that was lost. Now:
--   list has entries                     → has allergies
--   list empty, no_known_allergies true  → asked, none known
--   list empty, no_known_allergies false → not recorded
--
-- 1. Add patients.no_known_allergies. Every existing patient gets FALSE, "not
--    recorded": nothing is assumed about patients already in the app.
-- 2. A listed allergy always wins. The trigger clears the flag whenever the
--    list has an entry, so the two cannot contradict each other, whichever
--    app version (or person in the SQL editor) saves the row.
--
-- Access rules are untouched. The hospital rules on patients cover the new
-- column, and enforce_patient_role_rules() locks a new column for roles that
-- may change orders only. erase_patient_data() resets it to FALSE by itself.
-- The app version before this change keeps working (it ignores the column).
-- Safe to re-run.
--
-- Rollback (loses every "none known" answer; roll the app back first, it
-- reads this column):
--   DROP TRIGGER t_patients_allergy_answer ON public.patients;
--   DROP FUNCTION public.keep_allergy_answer_consistent();
--   ALTER TABLE public.patients DROP COLUMN no_known_allergies;
-- ============================================================================

-- Give up quickly rather than block the ward if the table is busy.
SET lock_timeout = '5s';

ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS no_known_allergies boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.patients.no_known_allergies IS
  'True: someone asked and no drug allergy is known. False with an empty drug_allergies: not recorded.';

CREATE OR REPLACE FUNCTION public.keep_allergy_answer_consistent() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
BEGIN
  IF NEW.no_known_allergies
     AND EXISTS (SELECT 1 FROM unnest(NEW.drug_allergies) AS a WHERE btrim(a) <> '') THEN
    NEW.no_known_allergies := false;
  END IF;
  RETURN NEW;
END;
$$;

-- Only the trigger runs it; nobody needs to call it.
REVOKE ALL ON FUNCTION public.keep_allergy_answer_consistent() FROM PUBLIC, anon, authenticated;

-- "t_" sorts after a_patients_role_rules: the role check sees the row as sent.
CREATE OR REPLACE TRIGGER t_patients_allergy_answer
  BEFORE INSERT OR UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.keep_allergy_answer_consistent();

RESET lock_timeout;
