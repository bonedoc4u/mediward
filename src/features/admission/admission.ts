/**
 * admission.ts — what can happen when a new patient is sent to the server, and
 * how a "number already used" answer is read (audit F2). Pure; no network.
 */
import { Gender, PatientStatus, type Patient } from '../../../types';

/** Who already has the IP number, as far as this user may see. */
export interface NumberHolder {
  /** "Patient A, 45 M, Ortho A bed 3" — or only the unit, for another unit's patient. */
  label: string;
  /** The signed-in user can open this patient. */
  visible: boolean;
}

export type AdmitResult =
  /** The server confirmed it. */
  | { status: 'saved'; patient: Patient }
  /** No answer from the server: kept on this phone and sent later. */
  | { status: 'queued'; reason: 'network' | 'auth' }
  /** Someone else has this IP number. Nothing was saved. */
  | { status: 'taken'; message: string }
  /** Nothing was saved, for another reason. */
  | { status: 'refused'; message: string };

/** The database refused a new patient because the IP number is in use. */
export function isNumberTakenError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('duplicate key') || msg.includes('unique constraint');
}

const sameText = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Is the stored patient the very admission we sent? That happens when the
 * first send was saved but its answer was lost. The moment consent was given,
 * to the millisecond, identifies one filled-in form; the name must match too.
 * Without a consent time nothing is certain, so the answer is no.
 */
export function isSameAdmission(sent: Patient, stored: Patient): boolean {
  if (!sent.consentGivenAt || !stored.consentGivenAt) return false;
  return new Date(sent.consentGivenAt).getTime() === new Date(stored.consentGivenAt).getTime()
    && sameText(sent.name, stored.name);
}

/** Describe who has the number. A user tied to one unit sees no name from another unit. */
export function describeHolder(
  stored: Pick<Patient, 'name' | 'age' | 'gender' | 'ward' | 'bed' | 'unit' | 'patientStatus'>, userUnit?: string,
): NumberHolder {
  if (userUnit && stored.unit !== userUnit) {
    return { label: `a patient in ${stored.unit ? `unit ${stored.unit}` : 'another unit'}`, visible: false };
  }
  const sex = stored.gender === Gender.Female ? 'F' : stored.gender === Gender.Male ? 'M' : '';
  const place = stored.patientStatus === PatientStatus.Discharged
    ? 'discharged' : `${stored.ward}${stored.bed ? ` bed ${stored.bed}` : ''}`;
  return { label: [stored.name, `${stored.age} ${sex}`.trim(), place].join(', '), visible: true };
}

/**
 * Is this number already in use, as far as this phone knows? Asked before a
 * new patient is kept on the phone, when the server cannot be asked. A listed
 * patient the server has confirmed has a version; one still waiting does not.
 */
export function takenOnThisPhone(
  ipNo: string, listed: readonly Patient[], numbersInQueue: readonly (string | undefined)[], userUnit?: string,
): NumberHolder | undefined {
  const known = listed.find(p => p.ipNo === ipNo);
  if (known) return describeHolder(known, userUnit);
  if (numbersInQueue.includes(ipNo)) return { label: 'another patient whose record is waiting on this phone', visible: false };
  return undefined;
}

/** What the admission form says when the number is in use. */
export function numberTakenMessage(ipNo: string, holder?: NumberHolder): string {
  const who = holder ? `already used by ${holder.label}` : 'already used in MediWard';
  const next = holder?.visible
    ? 'If this is the same patient, close this form and open their record. If not, check the number on the slip.'
    : 'Check the number on the slip. If it is right, type the full IPD number.';
  return `Not saved: IP number ${ipNo} is ${who}. ${next}`;
}

export const numberUncheckedMessage = (ipNo: string): string =>
  `Not saved: IP number ${ipNo} is already used, but MediWard could not check by whom. Check the connection and press Admit Patient again.`;
