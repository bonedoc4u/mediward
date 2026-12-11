/**
 * Date of Surgery edits from the patient's DOS chip.
 *
 * Setting a DOS ends the "planned" stage, so the planned OT date is dropped.
 * Clearing a DOS (a date set by mistake) only removes the date: the post-op
 * day is derived from it (calculatePOD), so POD, its alerts and the triage
 * order go back to "not yet operated" by themselves. The planned OT date
 * dropped when the DOS was set is not kept anywhere, so it is not restored;
 * it is re-entered from the Pending List if needed.
 */
import type { Patient } from '../../../types';

export function withSurgeryDate(patient: Patient, dos: string): Patient {
  return { ...patient, dos: dos || undefined, plannedDos: undefined };
}

export function withoutSurgeryDate(patient: Patient): Patient {
  return { ...patient, dos: undefined };
}
