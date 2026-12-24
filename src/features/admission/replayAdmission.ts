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
import { ClashError } from '../patient/clash/clashStore';
import { unknownEdit } from '../patient/saving/patientEdit';
import { rowOf, sendPatientEdit } from '../patient/saving/sendPatientEdit';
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
  const outcome = await sendPatientEdit({
    patient: stored, edit: unknownEdit(rowOf(patient)), direct: false, hospitalId: patient.hospitalId ?? undefined,
  });
  if (outcome.kind === 'saved') return outcome.version;
  if (outcome.kind === 'clash') throw new ClashError(outcome);
  throw new Error('network request failed: could not check the record before saving');
}
