/**
 * shiftHandover.ts — the ward snapshot counts and the shift handover PDF.
 *
 * Shared by the snapshot tiles (desktop and phone) and the dashboard's phone
 * "⋯" menu, so both export exactly the same report.
 */
import { PatientStatus, type Patient } from '../types';
import { isAwaitingPac } from './calculations';
import { handoverEntry, handoverOrder, isPacUnfitOrReview, placeOf } from '../src/features/handover/handoverEntry';
import { logExport } from '../services/auditLog';

/** Post-op day from the surgery date (dos), 1-based: the day of surgery is POD 1.
 *  Undefined if there was no surgery yet or it is in the future. */
export function calcPod(dos: string | undefined, today: string): number | undefined {
  if (!dos) return undefined;
  const diff = Math.round((new Date(today).getTime() - new Date(dos).getTime()) / 86_400_000);
  return diff >= 0 ? diff + 1 : undefined;
}

export interface ShiftSnapshot {
  surgeryToday: Patient[];
  pod01: Patient[];
  pacPending: Patient[];
  overdueTodos: Patient[];
}

export function buildShiftSnapshot(patients: readonly Patient[], today: string): ShiftSnapshot {
  return {
    surgeryToday: patients.filter(p => p.dos === today || p.plannedDos === today),
    // calcPod is 1-based (day of surgery = POD 1), so "POD 0–1" is calcPod 1 or 2.
    pod01: patients.filter(p => { const d = calcPod(p.dos, today); return d === 1 || d === 2; }),
    pacPending: patients.filter(isAwaitingPac),
    overdueTodos: patients.filter(p => p.todos.some(t => !t.isDone)),
  };
}

/** The PDF: a short overview, then every current patient in `patients`. */
export async function exportShiftHandoverPDF(patients: readonly Patient[], today: string): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF();
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const { onWard, wentHome } = handoverOrder(patients);
  const snapshot = buildShiftSnapshot(onWard, today);

  const pageH = doc.internal.pageSize.getHeight();
  const top = 20;
  const bottom = pageH - 18; // clear of the footer
  const LINE = 4.6;
  let y = 22;
  const room = (needed: number) => {
    if (y + needed > bottom) { doc.addPage(); y = top; }
  };
  const font = (size: number, style: 'bold' | 'normal' = 'normal') => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
  };
  const wrap = (text: string, width: number): string[] => doc.splitTextToSize(text, width);
  /** Line by line, so a very long note goes on to the next page. */
  const print = (lines: string[], x: number) => lines.forEach(line => { room(LINE); doc.text(line, x, y); y += LINE; });

  font(18, 'bold');
  doc.text('Ward Shift Handover Report', 20, y);
  y += 8;
  font(10);
  print([
    `Generated: ${dateStr} at ${timeStr}`,
    `Patients listed: ${onWard.length + wentHome.length}  (on the ward: ${onWard.length}, went home for now: ${wentHome.length})`,
    'Only the patients that the person who made this list can see in the app.',
  ], 20);
  doc.line(20, y - 1, 190, y - 1);
  y += 5;

  const overview = (title: string, list: Patient[], none: string) =>
    print(wrap(`${title} (${list.length}): ${list.length ? list.map(placeOf).join(', ') : none}`, 170), 20);
  overview('Critical', onWard.filter(p => p.patientStatus === PatientStatus.Critical), 'None');
  overview("Today's surgeries", snapshot.surgeryToday, 'None scheduled');
  overview('POD 0-1 watch', snapshot.pod01, 'None');
  overview('PAC pending', snapshot.pacPending, 'None pending');
  overview('PAC Unfit or Review', onWard.filter(isPacUnfitOrReview), 'None');
  overview('With open orders', snapshot.overdueTodos, 'None');

  const section = (title: string, list: Patient[]) => {
    y += 5;
    room(40); // keep the title with its first patient
    font(13, 'bold');
    doc.text(`${title} (${list.length})`, 20, y);
    y += 7;
    list.forEach((p, i) => {
      const { heading, lines } = handoverEntry(p, today);
      font(10, 'bold');
      const head = wrap(`${i + 1}.  ${heading}`, 170);
      font(9.5);
      const body = lines.flatMap(line => wrap(line, 162));
      // One patient stays on one page, unless a note is longer than a page.
      room(Math.min((head.length + body.length) * LINE, bottom - top));
      font(10, 'bold');
      print(head, 20);
      font(9.5);
      print(body, 28);
      y += 3;
    });
    if (list.length === 0) { font(10); print(['None'], 20); }
  };
  section('On the ward', onWard);
  if (wentHome.length > 0) section('Went home for now', wentHome);

  doc.setTextColor(150);
  font(8);
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.text(`MediWard — Confidential clinical document. Not for public distribution.  Page ${page} of ${pages}`, 20, pageH - 10);
  }

  doc.save(`shift-handover-${today}.pdf`);
  logExport('shift handover PDF', { patients: onWard.length + wentHome.length });
}
