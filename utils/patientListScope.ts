/**
 * Which patients the list on screen may hold: one user, one hospital, one unit.
 * A list loaded for one scope must never be shown for another.
 */
import type { Patient } from '../types';

export interface PatientListScope {
  userId: string | undefined;
  /** Hospital whose saved copies are used on this phone. */
  hospitalId: string;
  /** Set only for a superadmin: the hospital they opened, else their own. */
  viewingHospitalId: string | undefined;
  /** undefined = every unit. */
  unit: string | undefined;
}

/** One string per scope, to compare them. Empty when signed out. */
export function scopeKey(s: PatientListScope): string {
  return s.userId ? JSON.stringify([s.userId, s.hospitalId, s.viewingHospitalId ?? null, s.unit ?? null]) : '';
}

/** Same filter as the server queries, for lists that came from this phone. */
export function patientsInScope(patients: Patient[], s: PatientListScope): Patient[] {
  return patients.filter(p =>
    (!s.unit || p.unit === s.unit) && (!s.viewingHospitalId || p.hospitalId === s.viewingHospitalId));
}

/** `first`, followed by the patients that only `rest` has. */
export function mergePatientLists(first: Patient[], rest: Patient[]): Patient[] {
  const have = new Set(first.map(p => p.ipNo));
  return [...first, ...rest.filter(p => !have.has(p.ipNo))];
}
