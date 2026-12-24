/**
 * bed.ts — which patients are in the same bed (audit F9). Bed is free text,
 * so "4", "04" and "F-04" in one ward are read as one bed. Pure; no network.
 */
import { PatientStatus, type Patient } from '../../../types';

export type BedPlace = Pick<Patient, 'ipNo' | 'ward' | 'bed'>;

interface Bed {
  /** What stands before the dash: "F" in "F-04". */
  prefix: string;
  number: string;
}

/** Null when the text names no one bed: empty, or varanda without a number. */
export function parseBed(text: string | undefined): Bed | null {
  const parts = (text ?? '').toUpperCase()
    .replace(/^\s*BED\b/, '')
    .split(/[^A-Z0-9]+/).filter(Boolean)
    .map(part => part.replace(/\d+/g, digits => String(Number(digits))));
  if (parts.length === 0) return null;
  const whole = parts.join('');
  if (/^VB/.test(whole)) return whole === 'VB' ? null : { prefix: '', number: whole };
  const last = parts[parts.length - 1];
  // "12 A" is bed 12A, not bed A.
  return /\d/.test(last) ? { prefix: parts.slice(0, -1).join('-'), number: last } : { prefix: '', number: whole };
}

const wardKey = (ward: string | undefined) => (ward ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function isSameBed(a: Pick<Patient, 'ward' | 'bed'>, b: Pick<Patient, 'ward' | 'bed'>): boolean {
  const [x, y] = [parseBed(a.bed), parseBed(b.bed)];
  return !!x && !!y && wardKey(a.ward) === wardKey(b.ward) && x.number === y.number
    // With a prefix on one side only, it is the same bed written shorter.
    && (!x.prefix || !y.prefix || x.prefix === y.prefix);
}

/** Discharged and Went Home patients keep their bed on record but are not in it. */
export const holdsBed = (p: Pick<Patient, 'patientStatus'>): boolean =>
  p.patientStatus !== PatientStatus.Discharged && p.patientStatus !== PatientStatus.WentHome;

/** The other patients in this bed. */
export const holdersOf = <T extends BedPlace & Pick<Patient, 'patientStatus'>>(place: BedPlace, patients: readonly T[]): T[] =>
  patients.filter(p => p.ipNo !== place.ipNo && holdsBed(p) && isSameBed(p, place));

const NOBODY: readonly Patient[] = [];
/** One answer per patient list, so that a long ward list does the work once. */
const sharedIn = new WeakMap<readonly Patient[], Map<string, Patient[]>>();

/** The patients recorded in this patient's bed too, as far as this list shows. */
export function sharesBedWith(patient: Patient, patients: readonly Patient[]): readonly Patient[] {
  if (!holdsBed(patient)) return NOBODY;
  let shared = sharedIn.get(patients);
  if (!shared) {
    const wards = new Map<string, Patient[]>();
    for (const p of patients) {
      if (!holdsBed(p) || !parseBed(p.bed)) continue;
      const ward = wards.get(wardKey(p.ward));
      if (ward) ward.push(p); else wards.set(wardKey(p.ward), [p]);
    }
    shared = new Map();
    for (const ward of wards.values()) {
      for (const p of ward) {
        const others = holdersOf(p, ward);
        if (others.length > 0) shared.set(p.ipNo, others);
      }
    }
    sharedIn.set(patients, shared);
  }
  return shared.get(patient.ipNo) ?? NOBODY;
}
