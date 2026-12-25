/**
 * What a discharge or death summary may state by itself: only what somebody
 * recorded (audit CLIN-305). The app used to write "was performed…
 * uneventful" for a planned operation, and "afebrile, wound healthy" for all.
 */
import type { DischargeSummary, Patient } from '../../../types';
import { todayYmd } from '../../../utils/dates';
import { printText } from '../patient/printText';

/** Operated: a surgery date is recorded and has been reached. */
export const wasOperated = (p: Pick<Patient, 'dos'>, today = todayYmd()): boolean => !!p.dos && p.dos <= today;

interface OperationPart { title: string; text: string }

/** Operations done and planned, each under a heading that says which. */
export function operationParts(p: Patient, today = todayYmd()): OperationPart[] {
  const done = [...(p.priorSurgeries ?? []), ...(wasOperated(p, today) ? [{ procedure: p.procedure ?? '', dos: p.dos! }] : [])];
  const parts: OperationPart[] = [];
  if (done.length > 0) {
    parts.push({
      title: 'Procedure / Operation Done',
      text: done.map(o => `${o.procedure || 'Operation (name not recorded)'}  (Date: ${o.dos})`).join('\n'),
    });
  }
  if (p.procedure && !wasOperated(p, today)) {
    const date = p.dos || p.plannedDos;
    parts.push({ title: 'Planned Procedure (No Surgery Date Recorded)', text: p.procedure + (date ? `  (Planned for: ${date})` : '') });
  }
  return parts;
}

/** The same in sentences, for the course. Empty when nothing was recorded. */
export function treatmentSentences(p: Patient, today = todayYmd()): string {
  const out = (p.priorSurgeries ?? []).map(o => `${o.procedure || 'An operation'} was performed on ${o.dos}.`);
  if (wasOperated(p, today)) out.push(`${p.procedure || 'An operation'} was performed on ${p.dos}.`);
  else if (p.procedure) out.push(`${p.procedure} was planned; no surgery date is recorded.`);
  if (out.length === 0 && p.management === 'conservative') out.push('Patient was managed conservatively.');
  return out.join(' ');
}

/** The last four round notes. `note` holds a copy of the diagnosis; `roundNote` is what the doctor wrote. */
function roundNotes(p: Patient): string {
  const notes = (p.dailyRounds ?? [])
    .filter(r => r.roundNote?.trim())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-4)
    .map(r => `${r.date}: ${printText(r.roundNote!) ?? '(this note cannot be printed in its script; read it in the rounds and write it here)'}`);
  return notes.length ? `\n\nRound notes:\n${notes.join('\n')}` : '';
}

export function defaultCourse(p: Patient): string {
  return [
    `${p.name} (${p.age}y / ${p.gender}) was admitted on ${p.doa} with ${p.diagnosis}.`,
    p.comorbidities.length > 0 ? `Known comorbidities: ${p.comorbidities.join(', ')}.` : '',
    treatmentSentences(p),
  ].filter(Boolean).join(' ') + roundNotes(p);
}

export const defaultSummary = (p: Patient): DischargeSummary => ({
  hospitalCourse: defaultCourse(p),
  conditionAtDischarge: '', // somebody has to look at the patient
  dischargeMedications: '',
  followUpInstructions: 'Review in OPD.',
  followUpDate: '',
  woundCare: wasOperated(p) || p.priorSurgeries?.length ? 'Keep wound clean and dry. Change dressing as advised.' : '',
  restrictions: 'As advised by surgeon.',
  attendingDoctor: '',
  residentDoctor: '',
  icd10Code: '',
  icd10Secondary: '',
  finalDiagnosis: p.diagnosis,
});

/** Sentences the app used to fill in by itself. They are still in summaries saved before. */
const WRITTEN_BY_THE_APP = [
  'was performed under anesthesia. Post-operative course was uneventful.',
  'Stable, afebrile, vitals within normal limits. Wound healthy.',
  'The risks of leaving against medical advice, including deterioration, complications, and potential mortality, were explained to the patient/relative in their preferred language.',
];

/** Which of those are in these texts, to be checked by somebody. */
export const writtenByTheApp = (...texts: (string | undefined)[]): string[] =>
  WRITTEN_BY_THE_APP.filter(s => texts.some(t => t?.includes(s)));
