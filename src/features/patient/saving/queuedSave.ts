/**
 * queuedSave.ts — a patient save waiting on this phone. The queue keeps one
 * per patient, so a second one is added to the first instead of replacing it.
 */
import type { Patient } from '../../../../types';
import { changedColumns, composeEdits, editedFields, type PatientEdit } from './patientEdit';

export type QueuedPatientSave = Patient & {
  /** What was changed. Missing on a new patient, and on saves kept by older versions. */
  edit?: PatientEdit;
  /** Older versions: only these columns were to be sent. */
  onlyColumns?: readonly string[];
  /** The edit began from an older copy than `version`: read the server's record before saving. */
  checkFirst?: boolean;
};

export function combineSaves(older: QueuedPatientSave, newer: QueuedPatientSave): QueuedPatientSave {
  if (!newer.edit) return newer; // a whole new patient
  const patched = { ...older, ...editedFields(newer.edit) };
  if (older.edit) {
    return { ...patched, edit: composeEdits(older.edit, newer.edit), checkFirst: older.checkFirst || newer.checkFirst };
  }
  const narrow = older.onlyColumns && changedColumns(newer.edit).every(c => older.onlyColumns?.includes(c));
  return { ...patched, onlyColumns: narrow ? older.onlyColumns : undefined };
}
