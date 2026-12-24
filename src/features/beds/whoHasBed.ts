/**
 * whoHasBed.ts — asks the server who is in a bed. The list on the phone may
 * hold one unit only, and units share wards. Without an answer in time it
 * goes by that list and says so: a bed check must never stop an admission.
 */
import { supabase } from '../../../lib/supabase';
import { isAdmissionWaiting } from '../../../services/syncQueue';
import { waitingSave } from '../../../services/patientSaveQueue';
import { withTimeout } from '../../../utils/withTimeout';
import type { Patient } from '../../../types';
import { describeHolder } from '../admission/admission';
import { holdersOf, type BedPlace } from './bed';

const CHECK_TIMEOUT_MS = 4_000;

export type BedHolder = Pick<Patient, 'ipNo' | 'name' | 'age' | 'gender' | 'ward' | 'bed' | 'unit' | 'patientStatus'>;

async function fetchWardPatients(ward: string, hospitalId: string): Promise<BedHolder[]> {
  const { data, error } = await supabase
    .from('patients')
    .select('ip_no, name, age, gender, ward, bed, unit, patient_status')
    .eq('hospital_id', hospitalId)
    .eq('ward', ward)
    .is('deleted_at', null)
    .not('patient_status', 'in', '("Discharged","Went Home")')
    .limit(500);
  if (error) throw new Error(`fetchWardPatients: ${error.message}`);
  return (data ?? []).map(({ ip_no, patient_status, unit, ...row }) =>
    ({ ...row, ipNo: ip_no, unit: unit ?? undefined, patientStatus: patient_status }) as BedHolder);
}

export interface BedAnswer {
  holders: { ipNo: string; label: string }[];
  /** False: only the patients on this phone were looked at. */
  complete: boolean;
}

export async function whoHasBed(place: BedPlace, listed: readonly Patient[], hospitalId: string | undefined, userUnit?: string): Promise<BedAnswer> {
  let known: readonly BedHolder[] = listed;
  let complete = false;
  if (hospitalId && navigator.onLine) {
    try {
      const stored = await withTimeout(fetchWardPatients(place.ward, hospitalId), CHECK_TIMEOUT_MS);
      // A move or admission still waiting on this phone is newer than the server.
      const newer = listed.filter(p => waitingSave(p.ipNo) || isAdmissionWaiting(p.ipNo));
      known = [...newer, ...stored.filter(s => !newer.some(p => p.ipNo === s.ipNo))];
      complete = true;
    } catch (err) {
      console.error('[Beds] could not ask the server:', err);
    }
  }
  return {
    holders: holdersOf(place, known).map(p => ({ ipNo: p.ipNo, label: describeHolder(p, userUnit).label })),
    complete,
  };
}
