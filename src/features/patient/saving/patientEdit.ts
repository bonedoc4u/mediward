/**
 * patientEdit.ts — what one person changed in a patient record (audit F3).
 *
 * A save used to carry the whole record, so a phone with an older copy put
 * that copy over a colleague's work. An edit carries only the columns that
 * were changed, each with the value it had when the change was started. That
 * is what makes it possible to tell the two people's changes apart later.
 */
import type { Patient } from '../../../../types';
import { mergeById, mergeNames, missingFrom } from './mergeLists';
import { same } from './same';

export interface ColumnChange {
  from?: unknown;
  to: unknown;
  /** Kept on the phone by a version that did not record what was changed. */
  unknown?: true;
  /** Values this phone sent without getting an answer. If the server has one, it is ours, not a colleague's. */
  sent?: unknown[];
}

/** The server may or may not have received this edit. */
export const markSent = (edit: PatientEdit): PatientEdit =>
  Object.fromEntries(Object.entries(edit).map(([column, c]) =>
    [column, isChanged(c) && !c.sent?.some(v => same(v, c.to)) ? { ...c, sent: [...(c.sent ?? []), c.to] } : c]));

/** Columns by database name. A linked column that was not changed has from = to. */
export type PatientEdit = Record<string, ColumnChange>;

/**
 * Columns that only make sense together. If two people change different
 * columns of one group, neither result may be saved without asking.
 */
export const LINKED: Record<string, readonly string[]> = {
  bed:       ['ward', 'bed', 'unit'],
  surgery:   ['procedure', 'dos', 'planned_dos', 'prior_surgeries', 'management'],
  pac:       ['pac_status', 'pac_checklist', 'pac_flow'],
  allergies: ['drug_allergies', 'no_known_allergies'],
  discharge: ['patient_status', 'dod', 'discharge_summary', 'dama_summary', 'death_summary'],
  consent:   ['consent_given_at', 'consent_version'],
};

/** Never part of an edit: the identity of the row, and a day count the app works out from the dates. */
export const NOT_EDITED: readonly string[] = ['ip_no', 'hospital_id', 'pod'];

/** The group of a column: its linked group, or the column by itself. */
export const groupOf = (column: string): string =>
  Object.keys(LINKED).find(g => LINKED[g].includes(column)) ?? column;

export const columnsOf = (group: string): readonly string[] => LINKED[group] ?? [group];

export const isChanged = (c: ColumnChange): boolean => !!c.unknown || !same(c.from, c.to);

export const changedColumns = (edit: PatientEdit): string[] =>
  Object.keys(edit).filter(column => isChanged(edit[column]));

export type Row = Record<string, unknown>;

/** The changed columns of `after`, against the copy the person started from and what the list shows now. */
export function editBetween(started: Row, after: Row, listed: Row): PatientEdit {
  const changed = Object.keys(after).filter(c =>
    !NOT_EDITED.includes(c) && !same(after[c], started[c]) && !same(after[c], listed[c]));
  const edit: PatientEdit = {};
  for (const column of new Set(changed.map(groupOf).flatMap(columnsOf))) {
    edit[column] = { from: started[column] ?? null, to: (changed.includes(column) ? after[column] : started[column]) ?? null };
  }
  return edit;
}

/** A whole record of which it is not known what was changed. */
export function unknownEdit(row: Row, columns?: readonly string[]): PatientEdit {
  return Object.fromEntries(Object.keys(row)
    .filter(c => !NOT_EDITED.includes(c) && (!columns || columns.includes(c)))
    .map(c => [c, { to: row[c] ?? null, unknown: true as const }]));
}

/** Database columns as fields of a patient: drug_allergies → drugAllergies. */
export function fieldsOf(row: Row): Partial<Patient> {
  return Object.fromEntries(Object.entries(row).map(([column, value]) =>
    [column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value ?? undefined])) as Partial<Patient>;
}

/** What a person's edit makes of the record, whatever a colleague changed. */
export const editedFields = (edit: PatientEdit): Partial<Patient> =>
  fieldsOf(Object.fromEntries(changedColumns(edit).map(c => [c, edit[c].to])));

type List = readonly never[];
type Merge = (from: List, mine: List, theirs: List) => unknown[];
/** Lists that are combined item by item instead of being asked about. */
export const LIST_MERGE: Record<string, Merge | undefined> = {
  todos: mergeById,
  drug_allergies: mergeNames,
  comorbidities: mergeNames,
};
export const asList = (value: unknown) => (Array.isArray(value) ? value : []) as unknown as List;

/** Two edits of one person, one after the other, as a single edit. */
export function composeEdits(first: PatientEdit, next: PatientEdit): PatientEdit {
  const out: PatientEdit = { ...first };
  for (const [column, b] of Object.entries(next)) {
    const a = first[column];
    const merge = LIST_MERGE[column];
    if (!a) {
      out[column] = b;
    } else if (merge) {
      // Items a colleague added in between: the second edit saw them, the first did not.
      const seen = missingFrom(asList(b.from), [...asList(a.from), ...asList(a.to)]);
      out[column] = {
        ...a,
        ...(a.unknown ? {} : { from: [...asList(a.from), ...seen] }),
        to: merge(asList(b.from), asList(b.to), [...asList(a.to), ...seen] as List),
      };
    } else if (isChanged(b)) {
      // Did it start from our own first change, or from a colleague's newer value?
      out[column] = a.unknown || same(b.from, a.to)
        ? { ...a, to: b.to, ...(a.sent || b.sent ? { sent: [...(a.sent ?? []), ...(b.sent ?? [])] } : {}) } : b;
    }
  }
  return out;
}
