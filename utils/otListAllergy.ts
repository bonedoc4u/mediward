/**
 * otListAllergy — which patient record an OT-list row stands for, so the row
 * can show that patient's current allergy answer.
 *
 * An OT row keeps its own copy of the patient's details and staff can type over
 * them, so the allergy is looked up in the live record, never copied. The IP
 * number finds the record and the name must agree: a mistyped IP number could
 * be somebody else's. When in doubt the row says to check the record.
 */
import { Patient } from '../types';
import { OTPatient } from './otListTypes';

export const OT_ALLERGY_UNKNOWN = 'Allergies: check patient record';

type Row = Pick<OTPatient, 'ipNo' | 'name'>;

const plain = (s: string) => s.toLowerCase().replace(/[\s.,]+/g, '');

export function otRowPatient(row: Row, patients: readonly Patient[]): Patient | null {
  const ipNo = row.ipNo.trim();
  if (!ipNo) return null;
  const found = patients.find(p => p.ipNo.trim() === ipNo);
  return found && plain(found.name) === plain(row.name) ? found : null;
}

/** The allergy words for a printed row. `words` turns a record into text (PDF and Excel differ). */
export function otRowAllergy(row: Row, patients: readonly Patient[], words: (p: Patient) => string): string {
  const patient = otRowPatient(row, patients);
  return patient ? words(patient) : OT_ALLERGY_UNKNOWN;
}
