/** What the list on this phone shows while an edit is on its way, and after it was saved. */
import type { Patient } from '../../../../types';
import { editBetween, fieldsOf, type PatientEdit } from './patientEdit';
import { mergeEdit, myVersion } from './mergeEdit';
import { rowOf } from './sendPatientEdit';

/** `started`: the copy the person began with. `listed`: what the list shows now. */
export const buildEdit = (started: Patient, after: Patient, listed: Patient): PatientEdit =>
  editBetween(rowOf(started), rowOf(after), rowOf(listed));

/** The person's own change always shows, even over a colleague's. */
export function showEdit(patient: Patient, edit: PatientEdit): Patient {
  const { write, clashes } = mergeEdit(edit, rowOf(patient));
  return { ...patient, ...fieldsOf({ ...write, ...myVersion(edit, clashes) }) };
}

/** After the save: make sure the change is in, without touching a later one made on this phone. */
export const settleEdit = (patient: Patient, edit: PatientEdit): Patient =>
  ({ ...patient, ...fieldsOf(mergeEdit(edit, rowOf(patient)).write) });
