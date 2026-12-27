/** What the admission form holds, and what an empty one looks like. */
import { Gender, PacStatus, PatientStatus, type AdmissionSource, type Ward } from '../../../types';
import { todayYmd } from '../../../utils/dates';
import type { AllergyDraft } from '../patient/allergyAnswer';

export interface AdmitFormState {
  bed: string; ward: Ward; unit: string; ipNo: string;
  name: string; age: string; gender: Gender; mobile: string;
  diagnosis: string; modeOfInjury: string; doa: string; procedure: string; dos: string;
  pacStatus: PacStatus; patientStatus: PatientStatus;
  admissionSource: AdmissionSource | '';
  /** The patient agreed to have a slip photo read by an outside company, and one was taken. */
  slipPhotoAgreed?: boolean;
}

export const blankAdmission = ({ ward, unit, doa, source }: {
  ward: string; unit: string; doa?: string; source?: AdmissionSource;
}): AdmitFormState => ({
  bed: '', ward: ward as Ward, unit, ipNo: '',
  name: '', age: '', gender: Gender.Male, mobile: '',
  diagnosis: '', modeOfInjury: '', doa: doa ?? todayYmd(), procedure: '', dos: '',
  pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Review,
  admissionSource: source ?? '',
});

/**
 * Who the form is already about, or null when it holds nothing of a patient.
 * A bed alone does not count: it is often typed before the first scan.
 */
export function patientInForm(
  form: AdmitFormState, comorbidities: string[], typedComorbidity: string, allergy: AllergyDraft,
): string | null {
  const name = form.name.trim();
  const ipNo = form.ipNo.trim();
  if (name || ipNo) return name || `IP ${ipNo}`;
  const typed = [form.age, form.mobile, form.diagnosis, form.modeOfInjury, form.procedure, form.dos, typedComorbidity];
  const answered = allergy.answer !== null || allergy.list.length > 0 || allergy.typed.trim() !== '';
  const holdsMore = typed.some(t => t.trim()) || comorbidities.length > 0 || answered
    || form.pacStatus !== PacStatus.Pending || form.patientStatus !== PatientStatus.Review;
  return holdsMore ? 'a patient' : null;
}
