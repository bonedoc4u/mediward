/** Turns what the slip reader (parse-admission-slip) returned into form fields. */
import { Gender } from '../../../types';
import type { AdmitFormState } from './admitForm';

export interface SlipReading {
  patient_name: string;
  age: string;
  gender: string;
  ip_number: string;
  date_of_admission: string; // DD/MM/YYYY
  mobile_number: string;
  mobile_conflict: string;
  diagnosis: string;
  mode_of_injury: string;
  comorbidities: string[];
}

// DD/MM/YYYY → YYYY-MM-DD for the date input
function parseDDMMYYYY(s: string): string | null {
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
}

/** Only what could be read: an unread field is left out, never sent as blank. */
export function slipFields(r: SlipReading): Partial<AdmitFormState> {
  const fields: Partial<AdmitFormState> = {};
  if (r.ip_number) fields.ipNo = r.ip_number;
  const doa = r.date_of_admission ? parseDDMMYYYY(r.date_of_admission) : null;
  if (doa) fields.doa = doa;
  if (r.mobile_number) fields.mobile = r.mobile_number;
  if (r.patient_name) fields.name = r.patient_name;
  if (r.age) fields.age = r.age;
  if (r.gender === 'Female') fields.gender = Gender.Female;
  if (r.gender === 'Male') fields.gender = Gender.Male;
  if (r.diagnosis) fields.diagnosis = r.diagnosis;
  if (r.mode_of_injury) fields.modeOfInjury = r.mode_of_injury;
  return fields;
}
