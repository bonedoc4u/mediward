/** What the shift handover PDF says about each patient (audit CLIN-306). */
import { PacStatus, PatientStatus, type Patient } from '../../../types';
import { calculatePOD, hasPendingSurgery, needsPac, pacStage, sortByBed } from '../../../utils/calculations';
import { formatDayMonth } from '../../../utils/dates';
import { allergyPrintText } from '../patient/allergyPrint';
import { printText } from '../patient/printText';

export const READ_IN_APP = '(another script or symbol: read it in the app)';
const words = (text: string | undefined): string => (text?.trim() ? printText(text) ?? READ_IN_APP : '');

const isCritical = (p: Patient) => p.patientStatus === PatientStatus.Critical;

/** Everybody on the ward, critical first, then by ward and bed; those sent home for now apart. */
export function handoverOrder(patients: readonly Patient[]): { onWard: Patient[]; wentHome: Patient[] } {
  const current = patients
    .filter(p => p.patientStatus !== PatientStatus.Discharged)
    .sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)) || a.ward.localeCompare(b.ward, 'en', { numeric: true }) || sortByBed(a, b));
  return {
    onWard: current.filter(p => p.patientStatus !== PatientStatus.WentHome),
    wentHome: current.filter(p => p.patientStatus === PatientStatus.WentHome),
  };
}

/** "Ward 1 / Bed 5" */
export const placeOf = (p: Patient): string => `${words(p.ward)} / Bed ${words(p.bed) || '-'}`;

/** Surgery is still to come and PAC has seen the patient without passing them. */
export const isPacUnfitOrReview = (p: Patient): boolean =>
  needsPac(p) && hasPendingSurgery(p) && [PacStatus.Unfit, PacStatus.Review].includes(pacStage(p));

function surgeryText(p: Patient, today: string): string {
  const parts: string[] = [];
  const operation = words(p.procedure);
  if (p.dos && p.dos <= today) {
    const pod = calculatePOD(p.dos, today);
    parts.push(`${pod !== undefined ? `POD ${pod}, ` : ''}operated ${formatDayMonth(p.dos)}${operation ? `: ${operation}` : ''}`);
  } else if (p.dos) {
    parts.push(`surgery date ${formatDayMonth(p.dos)}${operation ? `: ${operation}` : ''}`);
  }
  if (needsPac(p) && hasPendingSurgery(p)) {
    const date = p.plannedDos;
    const when = !date ? 'surgery not dated' : date === today ? 'SURGERY TODAY' : `surgery planned ${formatDayMonth(date)}`;
    parts.push(`${when}${operation && !p.dos ? `: ${operation}` : ''}`, pacStage(p));
  }
  if (!needsPac(p)) parts.push('conservative');
  return parts.join('  ·  ');
}

export interface HandoverEntry { heading: string; lines: string[] }

export function handoverEntry(p: Patient, today: string): HandoverEntry {
  const orders = p.todos.filter(t => !t.isDone).map(t => words(t.task) || '(empty order)');
  const note = [...p.dailyRounds].filter(r => r.roundNote?.trim()).sort((a, b) => b.date.localeCompare(a.date))[0];
  const by = words(note?.roundNoteBy);
  return {
    heading: `${isCritical(p) ? 'CRITICAL  ·  ' : ''}${placeOf(p)}  ·  ${words(p.name)}  ·  ${p.age}y / ${p.gender}  ·  IP ${words(p.ipNo)}`,
    lines: [
      `Diagnosis: ${words(p.diagnosis) || 'not recorded'}`,
      [`Status: ${p.patientStatus}`, surgeryText(p, today)].filter(Boolean).join('  ·  '),
      allergyPrintText(p),
      orders.length ? `Open orders (${orders.length}): ${orders.map((o, i) => `${i + 1}) ${o}`).join('  ')}` : 'Open orders: none',
      note ? `Latest round note, ${formatDayMonth(note.date)}${by ? `, ${by}` : ''}: ${words(note.roundNote)}` : 'Round note: none',
    ],
  };
}
