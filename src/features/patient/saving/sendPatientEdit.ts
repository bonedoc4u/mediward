/**
 * sendPatientEdit.ts — sends one edit so that it can never undo a colleague's
 * (audit F3).
 *
 * The database accepts a save only if the record still has the version the
 * save names. If it has moved on, the record is read again, the edit is
 * applied to what is there now, and that is saved against the new version.
 * Sending the same edit twice is harmless: the second time nothing differs.
 */
import type { Patient } from '../../../../types';
import { fetchPatientById, patientToRow, upsertPatient } from '../../../../services/patientService';
import { calculatePOD } from '../../../../utils/calculations';
import { withTimeout } from '../../../../utils/withTimeout';
import { changedColumns, fieldsOf, groupOf, LIST_MERGE, type PatientEdit, type Row } from './patientEdit';
import { mergeEdit } from './mergeEdit';

export const SAVE_TIMEOUT_MS = 15_000;
const TRIES = 5;

export type SendOutcome =
  /** `record` is the whole record as saved, when it had to be read again. */
  | { kind: 'saved'; version?: number; record?: Patient }
  | { kind: 'gone' }
  | { kind: 'unreachable' }
  /** Both people changed `clashes`. `rest` is what still waits for an answer. */
  | { kind: 'clash'; remote: Patient; clashes: string[]; rest: PatientEdit };

interface Send {
  /** The record as this phone shows it, with the edit in it. */
  patient: Patient;
  edit: PatientEdit;
  /** False when the edit began from an older copy than `patient.version`. */
  direct: boolean;
  /** For a save kept by an older version: the columns it was to send (none = all). */
  directColumns?: readonly string[] | null;
  hospitalId?: string;
}

export const rowOf = (patient: Patient): Row => patientToRow(patient) as Row;

const save = (patient: Patient, columns?: readonly string[]) =>
  withTimeout(upsertPatient(patient, false, columns), SAVE_TIMEOUT_MS);

/** Lists that are combined, so they never depend on the rest of the edit. */
const isCombined = (column: string) => groupOf(column) === 'allergies' || !!LIST_MERGE[column];

const isStale = (err: unknown) => err instanceof Error && err.message.startsWith('CONCURRENT_EDIT:');

/** The stored day count follows from the dates, so it goes along with them. */
const withDayCount = (columns: string[]) =>
  columns.some(c => c === 'dos' || c === 'dod') ? [...columns, 'pod'] : columns;

export async function sendPatientEdit({ patient, edit, direct, directColumns, hospitalId }: Send): Promise<SendOutcome> {
  if (direct && (patient.version != null || patient.updatedAt)) {
    try {
      const columns = directColumns === undefined ? withDayCount(changedColumns(edit)) : directColumns ?? undefined;
      return { kind: 'saved', version: await save(patient, columns) };
    } catch (err) {
      if (!isStale(err)) throw err;
    }
  }

  for (let i = 0; i < TRIES; i++) {
    let remote: Patient | null;
    try {
      remote = await withTimeout(fetchPatientById(patient.ipNo, hospitalId), SAVE_TIMEOUT_MS);
    } catch {
      return { kind: 'unreachable' };
    }
    if (!remote) return { kind: 'gone' };

    const { write, clashes } = mergeEdit(edit, rowOf(remote));
    // While something waits for an answer only the combined lists go ahead: a
    // new order must not wait, but half a discharge must not be saved.
    const send = clashes.length === 0 ? write
      : Object.fromEntries(Object.entries(write).filter(([c]) => isCombined(c)));
    try {
      let record = remote;
      if (Object.keys(send).length > 0) {
        const merged: Patient = { ...remote, ...fieldsOf(send) };
        merged.pod = calculatePOD(merged.dos, merged.dod);
        const version = await save(merged, withDayCount(Object.keys(send)));
        record = { ...merged, version: version ?? remote.version };
      }
      if (clashes.length === 0) return { kind: 'saved', version: record.version, record };
      const rest = Object.fromEntries(Object.entries(edit).filter(([c]) => !isCombined(c) || clashes.includes(groupOf(c))));
      return { kind: 'clash', remote: record, clashes, rest };
    } catch (err) {
      if (!isStale(err)) throw err;
      // Someone saved between our read and our save: look again.
    }
  }
  return { kind: 'unreachable' };
}
