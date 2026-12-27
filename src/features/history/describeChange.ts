/** Turns a history entry into words a doctor can read. */
import type { ChangeEntry } from './historyApi';

export interface ChangeLine { label: string; from?: string; to?: string }

const TABLES: Record<string, string> = {
  patients: 'Patient record', rounds: 'Round', labs: 'Lab result', imaging: 'X-ray or scan', patient_vitals: 'Vitals',
  nursing_notes: 'Nursing note', medications_prescribed: 'Medicine', med_administrations: 'Medicine given',
  intake_output: 'Intake / output', wound_care: 'Wound care', blood_transfusion: 'Transfusion',
  ot_lists: 'OT list', ot_list_entries: 'OT list entry', consult_requests: 'Consult', handovers: 'Handover',
  app_users: 'Staff member', hospitals: 'Hospital', hospital_config: 'Hospital settings', ward_config: 'Ward',
  unit_chiefs: 'Unit chief', lab_type_config: 'Lab test type', medication_config: 'Medicine list',
  department_templates: 'Department form', invites: 'Invitation',
};
const ACTIONS = { CREATE: 'added', UPDATE: 'changed', DELETE: 'deleted' } as const;

const LABELS: Record<string, string> = {
  ip_no: 'IP number', patient_ip_no: 'IP number', doa: 'Admission date', dos: 'Surgery date', planned_dos: 'Planned surgery date',
  dod: 'Discharge date', todos: 'Orders', pac_flow: 'PAC checks', pac_status: 'PAC status', abha_id: 'ABHA ID',
  deleted_at: 'Removed', dama_summary: 'DAMA form', drug_allergies: 'Drug allergies', image_url: 'File',
  round_note_by_name: 'Written by', news2_score: 'NEWS2 score', spo2: 'SpO2', bp_systolic: 'BP systolic',
  bp_diastolic: 'BP diastolic', isDone: 'Done', bag_no: 'Bag number', amount_ml: 'Amount (ml)', c_arm: 'C-arm',
};
/** Ids that say nothing to a reader. */
const HIDDEN = new Set(['id', 'hospital_id', 'created_at', 'round_note_by', 'round_note_at', 'medication_id', 'ot_list_id', 'ward_id']);

export const entryTitle = (e: ChangeEntry): string => `${TABLES[e.table] ?? e.table} ${ACTIONS[e.action]}`;

const label = (key: string): string => {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);

function text(v: unknown): string {
  if (isEmpty(v)) return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.map(text).join(', ');
  if (isObj(v)) {
    const name = v.task ?? v.procedure ?? v.name ?? v.label;
    if (typeof name === 'string' && name) return name;
    return Object.entries(v).filter(([k, x]) => k !== 'id' && !isEmpty(x)).map(([k, x]) => `${label(k)}: ${text(x)}`).join('; ');
  }
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:/.test(s)) return historyTime(s);
  return s;
}

export const historyTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Lists of things (orders, fractures…): what was added, removed or changed in them. */
function listLines(name: string, from: Obj[], to: Obj[]): ChangeLine[] {
  const key = (o: Obj) => String(o.id ?? JSON.stringify(o));
  const before = new Map(from.map(o => [key(o), o]));
  const after = new Map(to.map(o => [key(o), o]));
  return [
    ...from.filter(o => !after.has(key(o))).map(o => ({ label: `${name}, removed`, from: text(o) })),
    ...to.filter(o => !before.has(key(o))).map(o => ({ label: `${name}, added`, to: text(o) })),
    ...to.flatMap(o => {
      const old = before.get(key(o));
      return old ? objectLines(`${name}: ${text(o)}`, old, o) : [];
    }),
  ];
}

function objectLines(name: string, from: Obj, to: Obj): ChangeLine[] {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter(k => !HIDDEN.has(k) && JSON.stringify(from[k] ?? null) !== JSON.stringify(to[k] ?? null))
    .flatMap(k => valueLines(`${name}, ${label(k).toLowerCase()}`, from[k], to[k]));
}

function valueLines(name: string, from: unknown, to: unknown): ChangeLine[] {
  const list = (v: unknown): Obj[] | null => (isEmpty(v) ? [] : Array.isArray(v) && v.every(isObj) ? v : null);
  if (Array.isArray(from) || Array.isArray(to)) {
    const a = list(from); const b = list(to);
    if (a && b) return listLines(name, a, b);
  }
  if (isObj(from) && isObj(to)) return objectLines(name, from, to);
  return [{ label: name, from: text(from), to: text(to) }];
}

export function changeLines(e: ChangeEntry): ChangeLine[] {
  return Object.entries(e.changes)
    .filter(([col]) => !HIDDEN.has(col)
      && !(col === 'patient_ip_no' && e.action !== 'UPDATE'))
    .flatMap(([col, { from, to }]): ChangeLine[] => {
      // rounds.note is a copy of the diagnosis; the doctor's words are in round_note.
      const name = e.table === 'rounds' && col === 'note' ? 'Diagnosis that day' : label(col);
      if (e.table === 'patients' && col === 'deleted_at') {
        return isEmpty(to) ? [{ label: 'Record restored' }] : [{ label: 'Record removed from every list' }];
      }
      if (e.action === 'CREATE') return isEmpty(to) ? [] : [{ label: name, to: text(to) }];
      if (e.action === 'DELETE') return isEmpty(from) ? [] : [{ label: name, from: text(from) }];
      return valueLines(name, from, to);
    });
}

export const lineText = (l: ChangeLine): string =>
  l.from === undefined && l.to === undefined ? l.label
    : `${l.label}: ${[l.from, l.to].filter(v => v !== undefined).join(' → ')}`;
