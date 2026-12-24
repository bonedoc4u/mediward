/**
 * replayAdmission.ts — sends a new patient that waited on this phone.
 *
 * "Number already used" has two meanings. Either the first send did reach the
 * server and only its answer was lost, or the number is someone else's. The
 * stored record tells them apart (audit F2: it was always taken as the first).
 */
import type { Patient } from '../../../types';
import { fetchPatientById, upsertPatient } from '../../../services/patientService';
import { NumberTakenError } from '../../../services/heldAdmissions';
import { mergeEdit } from '../patient/saving/mergeEdit';
import { fieldsOf, unknownEdit } from '../patient/saving/patientEdit';
import { rowOf } from '../patient/saving/sendPatientEdit';
import { describeHolder, isNumberTakenError, isSameAdmission } from './admission';

/**
 * Resolves with the record's version once the server has the patient.
 * `edited`: changed on this phone after it was first queued, so a copy that
 * is already on the server may be the older one.
 */
export async function replayAdmission(patient: Patient, edited: boolean, userUnit?: string): Promise<number | undefined> {
  try {
    return await upsertPatient(patient);
  } catch (err) {
    if (!isNumberTakenError(err)) throw err;
  }
  // If this fails nothing is decided: the admission stays queued.
  const stored = await fetchPatientById(patient.ipNo, patient.hospitalId ?? undefined);
  if (!stored) throw new NumberTakenError();
  if (!isSameAdmission(patient, stored)) throw new NumberTakenError(describeHolder(stored, userUnit));
  if (!edited) return stored.version;

  // Version 1 means nobody has touched it since our own first send. Otherwise
  // it is not known which differences are ours: never take over a colleague's.
  if (stored.version === 1) return upsertPatient({ ...patient, version: 1, updatedAt: stored.updatedAt });
  const { write, clashes } = mergeEdit(unknownEdit(rowOf(patient)), rowOf(stored));
  if (clashes.length > 0) {
    throw new Error(`${patient.name}: offline edit not applied — record was changed on another device.`);
  }
  const columns = Object.keys(write);
  return columns.length === 0 ? stored.version : upsertPatient({ ...stored, ...fieldsOf(write) }, false, columns);
}
