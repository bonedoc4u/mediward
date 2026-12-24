/**
 * side.ts — which side is operated on (audit F10). Somebody must choose it on
 * every OT list row. The fracture record is offered and compared, never copied:
 * it may be about an older fracture. Words in the diagnosis or operation are
 * only compared: "left hemiparesis" says nothing about the operation.
 */
import type { Fracture, Patient } from '../../../types';
import { otRowPatient } from '../../../utils/otListAllergy';
import type { OTPatient } from '../../../utils/otListTypes';

export const OT_SIDES = ['Left', 'Right', 'Both', 'Not applicable'] as const;
export type OTSide = (typeof OT_SIDES)[number];

type Row = Pick<OTPatient, 'ipNo' | 'name' | 'side' | 'diagnosis' | 'procedure'>;

/** Null when nobody has chosen. */
export const chosenSide = (row: Pick<OTPatient, 'side'>): OTSide | null =>
  OT_SIDES.find(s => s === row.side) ?? null;

/** For the printed lists. */
export const printedSide = (row: Pick<OTPatient, 'side'>): string => (chosenSide(row) ?? 'Not recorded').toUpperCase();

/** The sides something speaks of. */
interface Sides { left: boolean; right: boolean }
const says = ({ left, right }: Sides): OTSide => (left && right ? 'Both' : left ? 'Left' : right ? 'Right' : 'Not applicable');

function sidesInText(text: string): Sides {
  const both = /\bbilateral\b|\bb\/l\b/i.test(text);
  return {
    left: both || /\b(left|lt)\b|\(\s*l\s*\)/i.test(text),
    right: both || /\b(right|rt)\b|\(\s*r\s*\)/i.test(text),
  };
}

/** No answer when any fracture has no side: that one could be on either. */
function sidesOfFractures(fractures: readonly Fracture[] | undefined): Sides {
  if (!fractures?.length || fractures.some(f => !f.side)) return { left: false, right: false };
  return {
    left: fractures.some(f => f.side !== 'right'),
    right: fractures.some(f => f.side !== 'left'),
  };
}

/** What the patient's fracture record says, to offer beside a blank side. */
export function suggestedSide(row: Row, patients: readonly Patient[]): OTSide | null {
  const fractures = otRowPatient(row, patients)?.fractures;
  const side = says(sidesOfFractures(fractures));
  if (side === 'Not applicable') return null;
  // A left and a right fracture: this operation may be for one of them only.
  return side === 'Both' && !fractures?.some(f => f.side === 'bilateral') ? null : side;
}

/** Where the record disagrees with the chosen side, e.g. "Operation says right". */
export function sideDisagreements(row: Row, patients: readonly Patient[]): string[] {
  const chosen = chosenSide(row);
  if (!chosen) return [];
  const left = chosen === 'Left' || chosen === 'Both';
  const right = chosen === 'Right' || chosen === 'Both';
  const operation = sidesInText(row.procedure);
  // The operation must match exactly. The others may also speak of a side that
  // is not being operated on.
  const found: [string, Sides, boolean][] = [
    ['Operation', operation, operation.left !== left || operation.right !== right],
    ...([
      ['Diagnosis', sidesInText(row.diagnosis)],
      ['Fracture record', sidesOfFractures(otRowPatient(row, patients)?.fractures)],
    ] as [string, Sides][]).map(([source, s]): [string, Sides, boolean] =>
      [source, s, chosen === 'Not applicable' || (left && !s.left) || (right && !s.right)]),
  ];
  return found
    .filter(([, s, differs]) => (s.left || s.right) && differs)
    .map(([source, s]) => `${source} says ${says(s) === 'Both' ? 'left and right' : says(s).toLowerCase()}`);
}

export interface SideProblem { id: string; who: string; detail: string }
export interface SideCheck { missing: SideProblem[]; differing: SideProblem[] }

/** What stands in the way of printing these rows. */
export function checkSides(rows: readonly OTPatient[], patients: readonly Patient[]): SideCheck {
  const check: SideCheck = { missing: [], differing: [] };
  for (const row of rows) {
    const who = [row.name.trim() || 'Row without a name', row.category].filter(Boolean).join(', ');
    if (!chosenSide(row)) { check.missing.push({ id: row.id, who, detail: 'No side chosen' }); continue; }
    const differs = sideDisagreements(row, patients);
    if (differs.length > 0) check.differing.push({ id: row.id, who, detail: `${row.side} chosen. ${differs.join('. ')}.` });
  }
  return check;
}
