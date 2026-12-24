/** clashText.ts — both versions of a clashing change, in words, line by line. */
import type { Patient } from '../../../../types';
import { FRACTURE_REGIONS } from '../../../../utils/fractureClassifications';
import { allergyText } from '../allergyAnswer';
import { myVersion } from '../saving/mergeEdit';
import { columnsOf, fieldsOf, type Row } from '../saving/patientEdit';
import type { Clash } from './clashStore';

export interface ClashLine { label: string; mine: string; theirs: string }

const EMPTY = 'Not recorded';
/** An item with nothing to say but its name. */
const LISTED = 'Listed';

const LABELS: Record<string, string> = {
  bed: 'Bed', ward: 'Ward', unit: 'Unit', surgery: 'Surgery', pac: 'PAC', allergies: 'Drug allergies', discharge: 'Status and discharge',
  consent: 'Consent', doa: 'Admission date', dos: 'Surgery date', planned_dos: 'Planned surgery date', dod: 'Discharge date',
  prior_surgeries: 'Earlier surgeries', management: 'Treatment plan', pac_status: 'PAC status', pac_checklist: 'PAC checklist', pac_flow: 'PAC steps',
  pre_op_checklist: 'Pre-op checklist', patient_status: 'Status', discharge_summary: 'Discharge summary', dama_summary: 'DAMA summary',
  death_summary: 'Death summary', abha_id: 'ABHA number', mobile: 'Mobile number', specialty_data: 'Specialty details',
  icd10Code: 'ICD-10 code', icd10Secondary: 'Other ICD-10 codes',
};

const words = (key: string) => {
  const text = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const labelOf = (key: string): string => LABELS[key] ?? words(key);

function say(value: unknown, key: string): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = String(value);
  const day = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(text);
  if (day) return day[4] ? new Date(text).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : `${day[3]}/${day[2]}/${day[1]}`;
  if (key === 'management') return words(text);
  if (key === 'region') return FRACTURE_REGIONS.find(r => r.key === text)?.label ?? words(text);
  return text;
}

type Item = Record<string, unknown>;
const NAMES = ['task', 'label', 'region', 'system', 'procedure', 'name'];

/** "Where" → "what", for every value inside `value`. */
function flatten(value: unknown, label: string, key: string, out: Map<string, string>): void {
  if (value === null || value === undefined || value === '') return;
  if (Array.isArray(value)) {
    if (value.every(v => typeof v !== 'object')) { if (value.length) out.set(label, value.join(', ')); return; }
    value.forEach((item: Item, i) => {
      const nameKey = NAMES.find(n => item[n]);
      const { id: _id, clearedAt: _at, isDone, grade, ...rest } = item;
      if (nameKey) delete rest[nameKey];
      const place = `${label}: ${nameKey ? say(item[nameKey], nameKey) : i + 1}`;
      out.set(place, isDone !== undefined ? (isDone ? 'Done' : 'Not done') : grade ? String(grade) : LISTED);
      Object.entries(rest).forEach(([k, v]) => flatten(v, k === 'items' || k === 'classifications' ? place : `${place}, ${labelOf(k).toLowerCase()}`, k, out));
    });
    return;
  }
  if (typeof value === 'object') {
    Object.entries(value).forEach(([k, v]) => flatten(v, k === 'branches' ? label : `${label}: ${labelOf(k)}`, k, out));
    return;
  }
  out.set(label, say(value, key));
}

const linesOf = (row: Row, group: string): Map<string, string> => {
  const out = new Map<string, string>();
  if (group === 'allergies') out.set(LABELS.allergies, allergyText(fieldsOf(row) as Patient));
  else for (const column of columnsOf(group)) flatten(row[column], labelOf(column), column, out);
  return out;
};

/**
 * What the record would say with each answer. A line that is the same in both
 * is left out, unless the other person changed it: then both keep their change.
 */
export function clashLines({ edit, server }: Clash, group: string): ClashLine[] {
  const mine = linesOf({ ...server, ...myVersion(edit, [group]) }, group);
  const theirs = linesOf(server, group);
  const known = columnsOf(group).every(c => !edit[c]?.unknown);
  const before = linesOf(Object.fromEntries(columnsOf(group).map(c => [c, known && edit[c] ? edit[c].from : server[c]])), group);
  return [...new Set([...theirs.keys(), ...mine.keys(), ...before.keys()])]
    .filter(label => mine.get(label) !== theirs.get(label)
      || (theirs.get(label) !== before.get(label) && theirs.get(label) !== LISTED))
    .map(label => ({ label, mine: mine.get(label) ?? EMPTY, theirs: theirs.get(label) ?? EMPTY }));
}
