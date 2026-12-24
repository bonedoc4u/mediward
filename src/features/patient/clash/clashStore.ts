/**
 * clashStore.ts — questions this user still has to answer: two people changed
 * the same thing in one patient (audit F3). The edit stays on the phone, even
 * when the app is closed, until the user says which value to keep.
 */
import type { Patient } from '../../../../types';
import { enqueue, getAskingOps, rewriteQueue } from '../../../../services/syncQueue';
import { queuePatientSave } from '../../../../services/patientSaveQueue';
import { keepMine } from '../saving/mergeEdit';
import { changedColumns, groupOf, type PatientEdit, type Row } from '../saving/patientEdit';
import type { QueuedPatientSave } from '../saving/queuedSave';
import { rowOf, type SendOutcome } from '../saving/sendPatientEdit';

export type Choice = 'mine' | 'theirs';

export interface Clash {
  id: string;
  patient: Patient;
  edit: PatientEdit;
  /** The record as the server had it when the question came up. */
  server: Row;
  /** What both people changed: a linked group ("bed") or a single column. */
  groups: string[];
}

type Found = SendOutcome & { kind: 'clash' };

const toOp = ({ remote, rest, clashes }: Found) => ({
  payload: { ...remote, edit: rest } as QueuedPatientSave,
  asking: { server: rowOf(remote), groups: clashes },
});

/** Thrown by the replay: this save needs an answer, trying again cannot help. */
export class ClashError extends Error {
  constructor(readonly found: Found) {
    super('NEEDS_ANSWER: two people changed the same thing');
  }
}

export function getClashes(): Clash[] {
  return getAskingOps().map(op => {
    const { edit = {}, ...patient } = op.payload as QueuedPatientSave;
    return { id: op.id, patient, edit, server: op.asking?.server ?? {}, groups: op.asking?.groups ?? [] };
  });
}

/** An edit made just now. */
export function askAbout(found: Found): void {
  const { payload, asking } = toOp(found);
  enqueue('upsert_patient', payload, asking);
}

/** A save that was waiting on this phone becomes a question. */
export function turnIntoQuestion(opId: string, found: Found): void {
  rewriteQueue(ops => ops.map(op => (op.id === opId ? { ...op, ...toOp(found) } : op)));
}

/**
 * Saves the user's choice for each group, and the parts of the edit nobody
 * else touched. It is queued before the question goes, so closing the app at
 * any moment loses nothing. Returns what is to be sent, or null for nothing.
 */
export function answerClash(id: string, choices: Record<string, Choice>): PatientEdit | null {
  const clash = getClashes().find(c => c.id === id);
  if (!clash || clash.groups.some(g => !choices[g])) return null;
  const mine = clash.groups.filter(g => choices[g] === 'mine');
  const edit = Object.fromEntries(Object.entries(keepMine(clash.edit, clash.server, mine))
    // `unknown` and not asked about: it was the same on the server.
    .filter(([column, change]) => mine.includes(groupOf(column)) || (!clash.groups.includes(groupOf(column)) && !change.unknown)));
  const send = changedColumns(edit).length > 0;
  // Checked against the server again: if someone saved meanwhile, the user is asked again.
  if (send) queuePatientSave(clash.patient, edit, true);
  rewriteQueue(ops => ops.filter(op => op.id !== id));
  return send ? edit : null;
}
