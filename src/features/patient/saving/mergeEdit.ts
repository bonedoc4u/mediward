/**
 * mergeEdit.ts — one person's edit applied to the record as it is on the
 * server now (audit F3). Different things changed: both are kept. Orders,
 * allergies and comorbidities: combined. The same thing changed twice: a
 * clash, which only a person can decide.
 */
import {
  asList, changedColumns, columnsOf, groupOf, isChanged, LIST_MERGE, type PatientEdit, type Row,
} from './patientEdit';
import { same } from './same';

export interface MergeResult {
  /** Columns to save, with their values. Empty when the server already has it all. */
  write: Row;
  /** Groups both people changed. While there is one, nothing may be saved. */
  clashes: string[];
}

export function mergeEdit(edit: PatientEdit, server: Row): MergeResult {
  const write: Row = {};
  const clashes: string[] = [];
  for (const group of new Set(changedColumns(edit).map(groupOf))) {
    const result = group === 'allergies' ? mergeAllergies(edit, server)
      : LIST_MERGE[group] && !edit[group].unknown ? mergeList(group, edit, server)
      : group === 'todos' ? mergeUnknownOrders(edit, server)
      : takeOver(group, edit, server);
    if (!result) clashes.push(group);
    else for (const [column, value] of Object.entries(result)) if (!same(value, server[column])) write[column] = value;
  }
  return { write, clashes };
}

/** Null when a colleague changed the same group and the outcome differs. */
function takeOver(group: string, edit: PatientEdit, server: Row): Row | null {
  const columns = columnsOf(group).filter(c => edit[c]);
  const mine = columns.filter(c => isChanged(edit[c]) && !same(edit[c].to, server[c]));
  if (mine.length === 0) return {}; // both made the same change
  const theirs = columns.some(c =>
    edit[c].unknown || ![edit[c].from, ...(edit[c].sent ?? [])].some(known => same(known, server[c])));
  return theirs ? null : Object.fromEntries(mine.map(c => [c, edit[c].to]));
}

function mergeList(column: string, edit: PatientEdit, server: Row): Row {
  const { from, to } = edit[column];
  return { [column]: LIST_MERGE[column]!(asList(from), asList(to), asList(server[column])) };
}

/** Not known what was changed here: keep every order, and tick one only if both copies say done. */
function mergeUnknownOrders(edit: PatientEdit, server: Row): Row {
  const stored = asList(server.todos) as unknown as Array<{ id?: string; isDone?: boolean }>;
  const mine = asList(edit.todos.to) as unknown as typeof stored;
  const all = LIST_MERGE.todos!([], mine as never, stored as never) as typeof stored;
  return {
    todos: all.map(t => {
      const theirs = t.id ? stored.find(s => s.id === t.id) : undefined;
      return theirs && t.isDone && !theirs.isDone ? { ...t, isDone: false } : t;
    }),
  };
}

/** "No known allergies" against a named allergy is a contradiction, never a mix. */
function mergeAllergies(edit: PatientEdit, server: Row): Row | null {
  const names = edit.drug_allergies, none = edit.no_known_allergies;
  const from = asList(names.from), mine = asList(names.to), theirs = asList(server.drug_allergies);
  const merged = LIST_MERGE.drug_allergies!(from, mine, theirs);
  if (none.to === true && merged.length > 0) return null;
  const theyChoseNone = server.no_known_allergies === true && (none.unknown || none.from !== true);
  if (theyChoseNone && mine.length > 0) return null;
  const noneKnown = merged.length > 0 ? false : isChanged(none) && !none.unknown ? none.to : none.to || server.no_known_allergies;
  return { drug_allergies: merged, no_known_allergies: noneKnown ?? false };
}

/** One answer in several columns: my bed in someone else's ward is a place nobody chose. */
const WHOLE = ['allergies', 'bed'];

/** This person's own version of the groups that clash. */
export const myVersion = (edit: PatientEdit, clashes: readonly string[]): Row =>
  Object.fromEntries(Object.entries(edit)
    .filter(([c, change]) => clashes.includes(groupOf(c)) && (WHOLE.includes(groupOf(c)) || isChanged(change)))
    .map(([c, change]) => [c, change.to]));

/** The person saw the server's record and chose their own version of the groups that clash. */
export function keepMine(edit: PatientEdit, server: Row, clashes: readonly string[]): PatientEdit {
  const mine = myVersion(edit, clashes);
  return Object.fromEntries(Object.entries(edit).map(([column, change]) => {
    if (!clashes.includes(groupOf(column))) return [column, change];
    const stored = server[column] ?? null;
    return [column, { from: stored, to: column in mine ? mine[column] : stored }];
  }));
}
