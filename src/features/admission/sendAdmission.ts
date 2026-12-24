/**
 * sendAdmission.ts — sends one new patient and reports what the server said.
 *
 * Nothing is shown or stored here; the caller decides. The admission form
 * waits for this, so it can stay open with everything typed when the IP
 * number is already used (audit F2: the patient used to vanish).
 */
import type { Patient } from '../../../types';
import { fetchPatientById, upsertPatient } from '../../../services/patientService';
import { isAuthError, isRoleRefusal } from '../../../services/syncReplay';
import { PERMISSION_DENIED_MESSAGE } from '../../../utils/permissions';
import {
  describeHolder, isNumberTakenError, isSameAdmission, numberTakenMessage, numberUncheckedMessage, type AdmitResult,
} from './admission';

/** How long the form waits before the admission is kept on the phone instead. */
export const ADMIT_TIMEOUT_MS = 15_000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network request failed: no answer in time')), ADMIT_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export async function sendAdmission(patient: Patient, userUnit?: string): Promise<AdmitResult> {
  try {
    const version = await withTimeout(upsertPatient(patient));
    return { status: 'saved', patient: { ...patient, version: version ?? patient.version } };
  } catch (err) {
    if (isNumberTakenError(err)) return readClash(patient, userUnit);
    console.error('[Admission] not confirmed by the server:', err);
    if (isRoleRefusal(err)) return { status: 'refused', message: PERMISSION_DENIED_MESSAGE };
    return { status: 'queued', reason: isAuthError(err) ? 'auth' : 'network' };
  }
}

/** The number is in use: by this very admission (its first answer was lost), or by someone else? */
async function readClash(patient: Patient, userUnit?: string): Promise<AdmitResult> {
  let stored: Patient | null;
  try {
    stored = await withTimeout(fetchPatientById(patient.ipNo, patient.hospitalId ?? undefined));
  } catch (err) {
    console.error('[Admission] could not check who has the number:', err);
    return { status: 'refused', message: numberUncheckedMessage(patient.ipNo) };
  }
  if (stored && isSameAdmission(patient, stored)) return { status: 'saved', patient: stored };
  // Null: another hospital's or a removed patient's number. The person who is
  // admitting may not see that record, but must be told the number is used.
  return { status: 'taken', message: numberTakenMessage(patient.ipNo, stored ? describeHolder(stored, userUnit) : undefined) };
}
